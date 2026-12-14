/**
 * Résolution des entrées de calcul d'un devis/facture (création et PATCH partiel).
 *
 * Règles (lot 1, audit 13/12/2026) — fonction pure, sans base ni horloge :
 * - PATCH partiel idempotent : un champ absent du corps reprend la valeur stockée
 *   (colonnes base_target_ttc / discount_ttc / consumables_cost_ht / labor_explicit,
 *   repli sur l'instantané de calcul des anciens documents), jamais un zéro silencieux.
 * - Le TTC cible est le prix de BASE hors kilométrage facturé : reprendre total_ttc
 *   (qui inclut les km facturés) doublerait le kilométrage à chaque PATCH.
 * - Un TTC manuel explicite dans le corps gagne toujours sur le prix catalogue.
 * - Main-d'œuvre : seul un montant explicitement saisi est « explicite ». Un champ
 *   vide/null explicite efface la main-d'œuvre explicite (elle ne ressuscite pas
 *   depuis la valeur dérivée stockée) ; absent, l'état stocké est conservé.
 * - Arithmétique décimale : conversions en centimes entiers (BigInt), arrondi
 *   demi-loin-de-zéro, jamais de flottant pour un montant.
 */

export interface ResolvedQuoteCalculation {
  /** Prix TTC cible de base (avant remise, hors km facturés), ou null si le catalogue doit le fournir. */
  targetTtc: number | null;
  targetSource: 'manual' | 'stored' | 'catalog' | 'none';
  discountTtc: number;
  consumablesCostHt: number;
  /** undefined = pas de main-d'œuvre explicite (dérivée du prix cible). */
  laborSellingHt: number | undefined;
  laborExplicit: boolean;
  catalogPricing: boolean;
}

function present(source: any, ...keys: string[]): { found: boolean; value: any } {
  for (const key of keys) {
    if (source && source[key] !== undefined) return { found: true, value: source[key] };
  }
  return { found: false, value: undefined };
}

function isEmpty(value: any): boolean {
  return value === undefined || value === null || value === '';
}

/** Convertit une valeur décimale (nombre ou chaîne, virgule ou point, espaces) en centimes entiers. */
export function toCents(value: unknown): bigint {
  if (isEmpty(value)) return 0n;
  const raw = String(value).trim().replace(/[\s  ]/g, '').replace(',', '.');
  const match = raw.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
  if (!match) throw new Error(`Valeur invalide : montant « ${String(value).slice(0, 40)} »`);
  const negative = match[1] === '-';
  const fraction = match[3] || '';
  const exponent = Number(match[4] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) throw new Error('Valeur invalide : montant');
  const digits = BigInt(`${match[2]}${fraction}` || '0');
  const shift = 2 - fraction.length + exponent;
  let cents: bigint;
  if (shift >= 0) cents = digits * (10n ** BigInt(shift));
  else {
    const denominator = 10n ** BigInt(-shift);
    cents = (digits + denominator / 2n) / denominator;
  }
  return negative ? -cents : cents;
}

export function centsToEuros(cents: bigint): number {
  return Number(cents) / 100;
}

/** Arrondi monétaire au centime, demi-loin-de-zéro, sans flottant intermédiaire. */
export function roundMoney(value: unknown): number {
  return centsToEuros(toCents(value));
}

/**
 * Somme de lignes quantité × montant unitaire, en centimes entiers.
 * La quantité est convertie en micro-unités pour rester exacte (ex. 0,5 × 10,01 €).
 */
export function sumLineCents(lines: Array<{ quantity: unknown; unitAmount: unknown }>): bigint {
  let total = 0n;
  for (const line of lines) {
    const quantityMicro = toScaledUnits(line.quantity, 6);
    const unitCents = toCents(line.unitAmount);
    const product = quantityMicro * unitCents;
    const denominator = 1_000_000n;
    const negative = product < 0n;
    const absolute = negative ? -product : product;
    const rounded = (absolute + denominator / 2n) / denominator;
    total += negative ? -rounded : rounded;
  }
  return total;
}

function toScaledUnits(value: unknown, decimalPlaces: number): bigint {
  if (isEmpty(value)) return 0n;
  const raw = String(value).trim().replace(/[\s  ]/g, '').replace(',', '.');
  const match = raw.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
  if (!match) throw new Error(`Valeur invalide : quantité « ${String(value).slice(0, 40)} »`);
  const negative = match[1] === '-';
  const fraction = match[3] || '';
  const exponent = Number(match[4] || 0);
  const digits = BigInt(`${match[2]}${fraction}` || '0');
  const shift = decimalPlaces - fraction.length + exponent;
  let units: bigint;
  if (shift >= 0) units = digits * (10n ** BigInt(shift));
  else {
    const denominator = 10n ** BigInt(-shift);
    units = (digits + denominator / 2n) / denominator;
  }
  return negative ? -units : units;
}

function snapshotResult(current: any): any {
  const snap = current?.calculation_snapshot;
  if (!snap || typeof snap !== 'object') return {};
  return snap.result && typeof snap.result === 'object' ? snap.result : {};
}

function storedNumber(current: any, columnKeys: string[], snapshotKeys: string[]): number | null {
  const fromColumn = present(current, ...columnKeys);
  if (fromColumn.found && !isEmpty(fromColumn.value) && roundMoney(fromColumn.value) !== 0) return roundMoney(fromColumn.value);
  const result = snapshotResult(current);
  const fromSnapshot = present(result, ...snapshotKeys);
  if (fromSnapshot.found && !isEmpty(fromSnapshot.value)) return roundMoney(fromSnapshot.value);
  const snap = current?.calculation_snapshot;
  const fromSnapRoot = present(snap, ...snapshotKeys);
  if (fromSnapRoot.found && !isEmpty(fromSnapRoot.value)) return roundMoney(fromSnapRoot.value);
  if (fromColumn.found && !isEmpty(fromColumn.value)) return roundMoney(fromColumn.value);
  return null;
}

/**
 * @param body Corps de la requête (création ou PATCH partiel). `undefined` = absent,
 *             `null`/`''` = effacement explicite.
 * @param current Ligne stockée (PATCH) ou {} (création). Colonnes snake_case et
 *                calculation_snapshot éventuels.
 */
export function resolveQuoteCalculation(body: any, current: any = {}): ResolvedQuoteCalculation {
  const catalogBody = present(body, 'catalogPricing', 'catalog_pricing');
  const catalogStored = present(current, 'catalog_pricing', 'catalogPricing');
  let catalogPricing = catalogBody.found
    ? Boolean(catalogBody.value)
    : catalogStored.found ? Boolean(catalogStored.value) : false;

  // --- TTC cible de base ---
  const manual = present(body, 'finalPriceTtc', 'final_price_ttc', 'totalTtc', 'total_ttc');
  let targetTtc: number | null = null;
  let targetSource: ResolvedQuoteCalculation['targetSource'] = 'none';
  if (manual.found && !isEmpty(manual.value)) {
    // TTC manuel explicite : il gagne toujours sur le catalogue.
    targetTtc = roundMoney(manual.value);
    targetSource = 'manual';
    catalogPricing = false;
  } else if (manual.found && isEmpty(manual.value)) {
    // Effacement explicite du TTC : catalogue si demandé, sinon aucun prix cible
    // (le moteur construit alors le prix depuis les coûts + main-d'œuvre explicite).
    targetSource = catalogPricing ? 'catalog' : 'none';
  } else {
    const stored = storedNumber(current, ['base_target_ttc'], ['listPriceTtc', 'baseTargetTtc'])
      ?? storedNumber(current, ['final_price_ttc'], []);
    if (stored !== null && stored > 0) {
      targetTtc = stored;
      targetSource = 'stored';
      // Le prix stocké est déjà le prix retenu : le catalogue ne doit pas l'écraser
      // lors d'un PATCH partiel qui ne parle pas du prix.
      catalogPricing = false;
    } else if (catalogPricing) {
      targetSource = 'catalog';
    } else {
      // Dernier repli historique : total_ttc moins le kilométrage facturé stocké,
      // pour ne jamais réinjecter les km dans la base (double kilométrage).
      const total = present(current, 'total_ttc', 'totalTtc');
      if (total.found && !isEmpty(total.value)) {
        let baseCents = toCents(total.value);
        const mode = current?.mileage_mode ?? current?.mileageMode;
        if (mode === 'client_price') {
          const mileageTotal = present(current, 'mileage_total', 'mileageTotal');
          const vatRate = Number(current?.vat_rate ?? current?.vatRate ?? 0) || 0;
          if (mileageTotal.found && !isEmpty(mileageTotal.value)) {
            const mileageHtCents = toCents(mileageTotal.value);
            const vatBps = toScaledUnits(vatRate, 2);
            const mileageTtcCents = (mileageHtCents * (10_000n + vatBps) + 5_000n) / 10_000n;
            baseCents -= mileageTtcCents;
          }
        }
        if (baseCents > 0n) {
          targetTtc = centsToEuros(baseCents);
          targetSource = 'stored';
        }
      }
    }
  }

  // --- Remise et consommables : absent = stocké, null/'' = effacé (0) ---
  const discountBody = present(body, 'discountTtc', 'discount_ttc');
  const discountTtc = discountBody.found
    ? (isEmpty(discountBody.value) ? 0 : roundMoney(discountBody.value))
    : (storedNumber(current, ['discount_ttc'], ['discountTtc']) ?? 0);

  const consumablesBody = present(body, 'consumablesCostHt', 'consumables_cost_ht');
  const consumablesCostHt = consumablesBody.found
    ? (isEmpty(consumablesBody.value) ? 0 : roundMoney(consumablesBody.value))
    : (storedNumber(current, ['consumables_cost_ht'], ['consumablesCostHt']) ?? 0);

  // --- Main-d'œuvre explicite ---
  const laborBody = present(body, 'laborSellingHt', 'labor_selling_ht');
  let laborSellingHt: number | undefined;
  let laborExplicit: boolean;
  if (laborBody.found) {
    if (isEmpty(laborBody.value)) {
      // Champ vidé explicitement : plus de main-d'œuvre explicite, sans résurrection.
      laborSellingHt = undefined;
      laborExplicit = false;
    } else {
      laborSellingHt = roundMoney(laborBody.value);
      laborExplicit = true;
    }
  } else {
    const storedExplicit = present(current, 'labor_explicit', 'laborExplicit');
    const storedLabor = present(current, 'labor_selling_ht', 'laborSellingHt');
    if (storedExplicit.found && storedExplicit.value === true && storedLabor.found && !isEmpty(storedLabor.value)) {
      laborSellingHt = roundMoney(storedLabor.value);
      laborExplicit = true;
    } else {
      // Anciens documents (labor_explicit inconnu) : la valeur stockée était la
      // main-d'œuvre DÉRIVÉE du prix cible ; la réinjecter comme explicite la
      // compterait deux fois. Elle reste donc dérivée.
      laborSellingHt = undefined;
      laborExplicit = false;
    }
  }

  return { targetTtc, targetSource, discountTtc, consumablesCostHt, laborSellingHt, laborExplicit, catalogPricing };
}

/**
 * Total TTC (centimes) de lignes HT : arrondi au centime PAR LIGNE, en arithmétique
 * entière. Le prix unitaire HT est lu à 4 décimales (ex. prestation 10 € TTC à TVA
 * 20 % stockée 8,3333 HT) pour que 3 × 10 € TTC donnent 30,00 €, pas 29,99 €.
 */
export function linesHtToTtcCents(
  lines: Array<{ quantity: unknown; unitPriceHt: unknown }>,
  vatRate: unknown,
): bigint {
  const vatBps = toScaledUnits(vatRate, 2);
  let total = 0n;
  for (const line of lines) {
    const quantityMicro = toScaledUnits(line.quantity, 6);
    const unitMicroEuros = toScaledUnits(line.unitPriceHt, 6);
    const numerator = quantityMicro * unitMicroEuros * (10_000n + vatBps);
    const denominator = 1_000_000n * 10_000n * 10_000n;
    const negative = numerator < 0n;
    const absolute = negative ? -numerator : numerator;
    const rounded = (absolute + denominator / 2n) / denominator;
    total += negative ? -rounded : rounded;
  }
  return total;
}
