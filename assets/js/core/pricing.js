// GÉNÉRÉ depuis backend/src/services/pricing.ts (ne pas modifier à la main : npm run sync-pricing à la racine).
const BASIS_POINTS = 10000n;
const UNIT_SCALE = 1000000n;
function num(value, name, min, max) {
    if (value === undefined || value === null || value === '')
        return 0;
    // 15.4.69 — borne de saisie : une chaîne démesurée (appel API, brouillon altéré) est refusée
    // avant toute analyse numérique, plutôt que de coûter un parsing et une normalisation coûteux.
    if (typeof value === 'string' && value.length > 64)
        throw new Error(`Valeur invalide : ${name}`);
    const normalized = typeof value === 'string' ? value.trim().replace(',', '.') : value;
    const n = Number(normalized);
    if (!Number.isFinite(n) || n < min || n > max)
        throw new Error(`Valeur invalide : ${name}`);
    return n;
}
/** Convertit une décimale en unité entière sans opération monétaire flottante. */
function decimalUnits(value, decimalPlaces, name) {
    const raw = value === undefined || value === null || value === '' ? '0' : String(value).trim().replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
    const match = raw.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
    if (!match)
        throw new Error(`Valeur invalide : ${name}`);
    const negative = match[1] === '-';
    const fraction = match[3] || '';
    const exponent = Number(match[4] || 0);
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100)
        throw new Error(`Valeur invalide : ${name}`);
    const digits = BigInt(`${match[2]}${fraction}` || '0');
    const shift = decimalPlaces - fraction.length + exponent;
    let units;
    if (shift >= 0)
        units = digits * (10n ** BigInt(shift));
    else {
        const denominator = 10n ** BigInt(-shift);
        units = (digits + denominator / 2n) / denominator;
    }
    return negative ? -units : units;
}
function roundHalfUp(numerator, denominator) {
    if (denominator <= 0n)
        throw new RangeError('Le dénominateur doit être positif.');
    const negative = numerator < 0n;
    const absolute = negative ? -numerator : numerator;
    const rounded = (absolute + denominator / 2n) / denominator;
    return negative ? -rounded : rounded;
}
function safeCents(value, name) {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
        throw new RangeError(`${name} dépasse la précision entière sûre.`);
    }
    return value;
}
function euros(cents) { return Number(safeCents(cents, 'Montant')) / 100; }
function multiplyRate(amountCents, rateBps) {
    return roundHalfUp(amountCents * rateBps, BASIS_POINTS);
}
function grossTtc(htCents, vatBps) {
    return roundHalfUp(htCents * (BASIS_POINTS + vatBps), BASIS_POINTS);
}
function contributionBasis(value) {
    const normalized = String(value || 'ca_ht');
    return normalized === 'gross_margin' ? 'gross_margin' : normalized === 'profit' ? 'profit' : 'ca_ht';
}
// 15.4.69 — aucun cache de recalcul : chaque appel repart de son entrée et rend un objet
// indépendant. Une valeur périmée ou une mutation d'un résultat ne peut donc jamais contaminer
// le calcul suivant, et le coût (arithmétique BigInt en microsecondes) reste négligeable.
/**
 * Calcule une pièce commerciale (devis ou facture) à partir des coûts et du prix cible.
 *
 * @param input Coûts d'achat, livraison, main-d'œuvre, kilométrage, TVA, cotisations et prix
 *              cible (driver 'ttc' pour un TTC imposé, 'net' pour une marge nette visée).
 * @returns Montants HT/TVA/TTC, lignes de cotisation, marge brute et nette, indicateurs de taux.
 * @throws Error si une valeur est hors bornes, si le cumul des taux atteint 100 % ou si un
 *         résultat dépasse la précision entière sûre.
 */
export function computePricing(input) {
    num(input.partCost, 'pièce', 0, 1e9);
    num(input.shippingCost, 'livraison', 0, 1e9);
    // Prompt 03 — consommables : coût direct additionnel (hors pièces cataloguées), 0 par défaut.
    num(input.consumablesCostHt, 'consommables', 0, 1e9);
    num(input.mileageKm, 'kilométrage', 0, 1e7);
    num(input.mileageRate, 'frais kilométriques', 0, 1e4);
    num(input.mileageInternalRate, 'coût kilométrique interne', 0, 1e4);
    num(input.mileageClientRate, 'tarif kilométrique client', 0, 1e4);
    num(input.vatRate, 'TVA', 0, 100);
    num(input.coefficientValue ?? input.coefficientPercent, 'coefficient', 0, 1e6);
    const partQuantityValue = Math.max(1, num(input.partQuantity, 'quantité de pièces', 1, 1e7));
    num(input.laborInternalCostHt, 'coût interne main-d’œuvre', 0, 1e9);
    const explicitLaborValue = input.laborSellingHt === undefined || input.laborSellingHt === null || input.laborSellingHt === ''
        ? null : num(input.laborSellingHt, 'prix de vente main-d’œuvre', 0, 1e9);
    num(input.targetTtc, 'prix TTC', 0, 1e9);
    num(input.targetNet, 'résultat net', -1e9, 1e9);
    const part = decimalUnits(input.partCost, 2, 'pièce');
    const ship = decimalUnits(input.shippingCost, 2, 'livraison');
    const consumables = decimalUnits(input.consumablesCostHt, 2, 'consommables');
    const km = decimalUnits(input.mileageKm, 6, 'kilométrage');
    const legacyMileage = decimalUnits(input.mileageRate, 6, 'frais kilométriques');
    const internalMileageRate = input.mileageInternalRate == null || input.mileageInternalRate === ''
        ? legacyMileage : decimalUnits(input.mileageInternalRate, 6, 'coût kilométrique interne');
    const clientMileageRate = input.mileageClientRate == null || input.mileageClientRate === ''
        ? legacyMileage : decimalUnits(input.mileageClientRate, 6, 'tarif kilométrique client');
    const vatBps = decimalUnits(input.vatRate, 2, 'TVA');
    const coefficient = decimalUnits(input.coefficientValue ?? input.coefficientPercent, 2, 'coefficient');
    const partQuantity = decimalUnits(partQuantityValue, 6, 'quantité de pièces');
    const internalLabor = decimalUnits(input.laborInternalCostHt, 2, 'coût interne main-d’œuvre');
    const explicitLabor = explicitLaborValue === null ? null : decimalUnits(input.laborSellingHt, 2, 'prix de vente main-d’œuvre');
    // Prompt 03 — le TTC cible devient mutable : la remise est déduite AVANT calcul, la
    // valeur d'origine reste tracée dans listPriceTtc.
    let targetTtc = decimalUnits(input.targetTtc, 2, 'prix TTC');
    const targetNet = decimalUnits(input.targetNet, 2, 'résultat net');
    // Distances et tarifs sont convertis en micro-unités : le résultat reste calculé en centimes.
    const mileageInternal = roundHalfUp(km * internalMileageRate, 10000000000n);
    const mileageClient = roundHalfUp(km * clientMileageRate, 10000000000n);
    const mileageMode = input.mileageMode === 'client_price' ? 'client_price' : 'margin';
    const driver = input.driver === 'net' ? 'net' : 'ttc';
    const unit = input.coefficientUnit === 'euro' ? 'euro' : 'percent';
    const coefficientBasisValue = String(input.coefficientBasis || 'purchase');
    // Le coefficient commercial s'applique au coût d'achat, il ne modifie jamais le prix du fournisseur.
    const coefficientMarkup = coefficientBasisValue === 'purchase'
        ? unit === 'percent' ? multiplyRate(part, coefficient) : roundHalfUp(coefficient * partQuantity, UNIT_SCALE)
        : 0n;
    const adjustedPart = part + coefficientMarkup;
    // Prompt 03 — les consommables entrent dans le prix plancher comme les autres coûts
    // directs (0 par défaut : le comportement historique est inchangé).
    const minimumSelling = adjustedPart + ship + mileageInternal + consumables;
    // Prompt 03 — remise TTC : déduite du prix cible AVANT calcul, tracée dans le résultat
    // (listPriceTtc − discountTtc = TTC effectif). Refusée sur le calcul inverse (driver net) :
    // le prix y est déduit du résultat visé, une remise n'y aurait pas de sens défini.
    const listPriceTtc = targetTtc;
    num(input.discountTtc, 'remise', 0, 1e9);
    const discount = decimalUnits(input.discountTtc, 2, 'remise');
    if (discount > 0n) {
        if (driver === 'net')
            throw new Error('La remise TTC s’applique au calcul à partir du prix cible (driver « ttc »), pas au calcul inverse par résultat net.');
        if (discount > targetTtc)
            throw new Error('La remise dépasse le prix TTC cible.');
        targetTtc = targetTtc - discount;
    }
    const contributionsInput = Array.isArray(input.contributions) ? [...input.contributions] : [];
    // 15.4.69 — borne anti-abus : le classeur en accepte 5, le moteur applicatif 32 ; au-delà,
    // la charge de calcul n'a plus de sens métier et la requête est refusée explicitement.
    if (contributionsInput.length > 32)
        throw new Error('Trop de cotisations : 32 au maximum.');
    if (!contributionsInput.length && input.urssafRate !== undefined) {
        contributionsInput.push({ name: 'Cotisations sociales', rate: input.urssafRate, basis: 'ca_ht', mandatory: true });
    }
    const contributions = contributionsInput.map((rawContribution) => {
        // 15.4.68 — une ligne de cotisation nulle ou mal formée (brouillon local, appel API) ne
        // doit jamais produire une exception technique : elle est traitée comme une cotisation à 0 %.
        const contribution = (rawContribution && typeof rawContribution === 'object' ? rawContribution : {});
        num(contribution.rate, 'taux de cotisation', 0, 99.99);
        return {
            name: String(contribution.name || 'Cotisation'),
            rateBps: decimalUnits(contribution.rate, 2, 'taux de cotisation'),
            basis: contributionBasis(contribution.basis),
            mandatory: contribution.mandatory !== false,
        };
    });
    const billedMileage = mileageMode === 'client_price' ? mileageClient : 0n;
    let baseRevenue;
    let baseTtc;
    let baseTargetTtc;
    let totalHt;
    let laborSelling;
    if (driver === 'net' && explicitLabor === null) {
        // Refuse les paramètres qui ne permettent pas un inverse fiable et monotone.
        // La recherche utilise exactement le même ordre d'arrondi que le calcul final,
        // y compris les cotisations assises sur la marge ou le résultat intermédiaire.
        const totalRate = contributions.reduce((sum, c) => sum + c.rateBps, 0n);
        if (totalRate >= BASIS_POINTS)
            throw new Error('Le cumul des taux pour le calcul inverse doit rester inférieur à 100 %.');
        const direct = adjustedPart + ship + mileageInternal + internalLabor + consumables;
        const netForRevenue = (revenue) => {
            const gross = revenue + billedMileage - direct;
            let accumulated = 0n;
            let provisional = gross;
            for (const contribution of contributions) {
                const basis = contribution.basis === 'gross_margin'
                    ? gross
                    : contribution.basis === 'profit' ? provisional : revenue + billedMileage;
                const amount = multiplyRate(basis > 0n ? basis : 0n, contribution.rateBps);
                accumulated += amount;
                provisional = gross - accumulated;
            }
            return gross - accumulated;
        };
        let low = 0n;
        let high = 0n;
        if (netForRevenue(0n) < targetNet) {
            high = direct + targetNet - billedMileage;
            if (high < 1n)
                high = 1n;
            while (netForRevenue(high) < targetNet) {
                if (high > BigInt(Number.MAX_SAFE_INTEGER) / 2n) {
                    throw new RangeError('Le prix nécessaire dépasse la plage de calcul sûre.');
                }
                high *= 2n;
            }
            while (low < high) {
                const middle = (low + high) / 2n;
                if (netForRevenue(middle) >= targetNet)
                    high = middle;
                else
                    low = middle + 1n;
            }
        }
        baseRevenue = low;
        baseTargetTtc = grossTtc(baseRevenue, vatBps);
        baseTtc = baseTargetTtc;
        totalHt = baseRevenue + billedMileage;
        laborSelling = baseRevenue - adjustedPart - ship - mileageInternal - consumables;
        if (laborSelling < 0n)
            laborSelling = 0n;
    }
    else if (driver === 'net' && explicitLabor !== null) {
        laborSelling = explicitLabor;
        baseRevenue = adjustedPart + ship + mileageInternal + consumables + laborSelling;
        baseTargetTtc = grossTtc(baseRevenue, vatBps);
        baseTtc = baseTargetTtc;
        totalHt = baseRevenue + billedMileage;
    }
    else if (explicitLabor !== null && targetTtc <= 0n) {
        laborSelling = explicitLabor;
        baseRevenue = adjustedPart + ship + mileageInternal + consumables + laborSelling;
        baseTargetTtc = grossTtc(baseRevenue, vatBps);
        baseTtc = baseTargetTtc;
        totalHt = baseRevenue + billedMileage;
    }
    else {
        // Le TTC saisi est la référence métier : on le conserve au centime près.
        // targetIncludesMileage : le TTC saisi est alors le TOTAL client, km facturés
        // inclus ; la base hors km en est déduite (jamais de double kilométrage).
        if (input.targetIncludesMileage === true && mileageMode === 'client_price' && targetTtc > 0n) {
            targetTtc = targetTtc - grossTtc(billedMileage, vatBps);
            if (targetTtc < 0n)
                throw new Error('Le prix TTC total est inférieur au kilométrage facturé.');
        }
        baseTargetTtc = targetTtc;
        baseTtc = targetTtc;
        baseRevenue = roundHalfUp(targetTtc * BASIS_POINTS, BASIS_POINTS + vatBps);
        laborSelling = explicitLabor ?? (baseRevenue - adjustedPart - ship - mileageInternal - consumables);
        if (explicitLabor === null && laborSelling < 0n)
            laborSelling = 0n;
        totalHt = baseRevenue + billedMileage;
    }
    const directCosts = adjustedPart + ship + mileageInternal + internalLabor + consumables;
    const grossMargin = totalHt - directCosts;
    const contributionRows = [];
    let contributionsTotal = 0n;
    let provisionalProfit = grossMargin;
    for (const contribution of contributions) {
        const base = contribution.basis === 'gross_margin' ? grossMargin : contribution.basis === 'profit' ? provisionalProfit : totalHt;
        const amount = multiplyRate(base > 0n ? base : 0n, contribution.rateBps);
        contributionsTotal += amount;
        provisionalProfit = grossMargin - contributionsTotal;
        contributionRows.push({ name: contribution.name, rate: Number(contribution.rateBps) / 100, basis: contribution.basis, amount: euros(amount), mandatory: contribution.mandatory });
    }
    const netResult = grossMargin - contributionsTotal;
    const mileageBilledTtc = grossTtc(billedMileage, vatBps);
    const totalTtc = baseTtc + mileageBilledTtc;
    const vat = totalTtc - totalHt;
    const safeGrossMargin = safeCents(grossMargin, 'Marge brute');
    const safeNetResult = safeCents(netResult, 'Résultat net');
    const grossMarginRate = totalHt > 0n ? Number(roundHalfUp(grossMargin * 10000n, totalHt)) / 100 : 0;
    const netResultRate = totalHt > 0n ? Number(roundHalfUp(netResult * 10000n, totalHt)) / 100 : 0;
    // Prompt 03 — taux de marque : marge brute / prix de vente HT (≠ taux de marge, assis sur le CA).
    const markupRate = totalHt > 0n ? Number(roundHalfUp(grossMargin * 10000n, totalHt)) / 100 : 0;
    const result = {
        purchaseHt: euros(part),
        coefficientMarkupHt: euros(coefficientMarkup),
        shippingHt: euros(ship),
        directCostsHt: euros(directCosts),
        consumablesCostHt: euros(consumables),
        listPriceTtc: euros(listPriceTtc),
        discountTtc: euros(discount),
        markupRate,
        internalLaborCostHt: euros(internalLabor),
        mileageKm: Number(km) / 1_000_000,
        mileageInternalRate: euros(mileageInternal),
        mileageClientRate: euros(mileageClient),
        mileageTotal: euros(mileageMode === 'margin' ? mileageInternal : mileageClient),
        billedMileageHt: euros(billedMileage),
        mileageBilledTtc: euros(mileageBilledTtc),
        totalHt: euros(totalHt),
        vat: euros(vat),
        totalTtc: euros(totalTtc),
        baseTargetTtc: euros(baseTargetTtc),
        baseTtc: euros(baseTtc),
        baseRevenueHt: euros(baseRevenue),
        laborHt: euros(safeGrossMargin),
        laborSellingHt: euros(laborSelling),
        grossMargin: euros(safeGrossMargin),
        grossMarginRate,
        contributionsTotal: euros(contributionsTotal),
        contributions: contributionRows,
        // 15.4.69 — l’estimation portait la PREMIÈRE cotisation seulement : un régime à plusieurs
        // lignes (maladie, retraite, CFP…) sous-estimait le coût social. Elle somme désormais toutes
        // les lignes retenues, comme la marge nette, et reste nulle sans cotisation.
        urssafEstimate: euros(contributionsTotal),
        netMargin: euros(safeNetResult),
        netResult: euros(safeNetResult),
        marginRate: netResultRate,
        netResultRate,
        minimumSellingHt: euros(minimumSelling),
        belowMinimumPrice: baseRevenue < minimumSelling,
        loss: grossMargin < 0n,
        driver,
        mileageMode,
    };
    return result;
}
