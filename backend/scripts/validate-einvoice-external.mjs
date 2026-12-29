// Lot 6 (§4.18) — porte de validation EXTERNE UBL/CII (XSD + Schematron officiels).
//
// Le validateur interne (electronic-invoice-validate.ts) est structurel et
// arithmétique : il ne prouve ni la conformité XSD, ni les règles Schematron
// EN 16931 / CIUS-FR, ni l'acceptation par une plateforme agréée. Ce script
// est la seule voie pour obtenir cette preuve, et il échoue FERMÉ :
//   - artefacts officiels absents (XSD/Schematron non fournis par l'opérateur)
//     => statut BLOQUÉ, code de sortie 3, aucune conformité annoncée ;
//   - validateur Schematron non configuré => BLOQUÉ également ;
//   - succès des deux validateurs => preuve limitée à CE fichier, avec les
//     empreintes SHA-256 du fichier et des artefacts utilisés (traçabilité).
//
// Aucun artefact n'est téléchargé par ce script (pas d'URL devinée, pas de
// réseau implicite) : l'opérateur fournit les artefacts officiels versionnés
// (UBL 2.1 / CII D16B, Schematron EN 16931 + règles françaises applicables)
// et le lanceur Schematron de son choix (ex. Saxon + XSLT compilé).
//
// Usage :
//   node scripts/validate-einvoice-external.mjs --format ubl|cii \
//     --file facture.xml --xsd chemin/schema.xsd --schematron chemin/regles.sch
// Environnement :
//   AURION_XSD_VALIDATOR_CMD       (défaut : xmllint, appelé sans shell :
//                                   <cmd> --noout --schema <xsd> <file>)
//   AURION_SCHEMATRON_VALIDATOR_CMD gabarit sans shell, jetons {file} et
//                                   {schematron} remplacés, ex. :
//                                   "java -jar saxon.jar -s:{file} -xsl:{schematron}.xsl"
//                                   (le lanceur doit sortir en échec si une
//                                   règle Schematron est violée)
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

const format = arg('--format');
const file = arg('--file');
const xsd = arg('--xsd');
const schematron = arg('--schematron');

const blocked = (reasons) => {
  console.error('BLOQUÉ — validation externe XSD/Schematron non effectuée, conformité NON prouvée :');
  for (const reason of reasons) console.error(`  - ${reason}`);
  console.log(JSON.stringify({ status: 'blocked', format: format || null, reasons }, null, 2));
  process.exit(3);
};

const reasons = [];
if (!['ubl', 'cii'].includes(format || '')) reasons.push('--format ubl|cii requis.');
if (!file || !existsSync(file) || statSync(file).size <= 0) reasons.push('--file : fichier XML existant et non vide requis.');
if (!xsd || !existsSync(xsd)) reasons.push('--xsd : schéma XSD officiel (artefact versionné fourni par l’opérateur) absent.');
if (!schematron || !existsSync(schematron)) reasons.push('--schematron : règles Schematron officielles (artefact versionné fourni par l’opérateur) absentes.');
const schematronCmd = process.env.AURION_SCHEMATRON_VALIDATOR_CMD || '';
if (!schematronCmd) reasons.push('AURION_SCHEMATRON_VALIDATOR_CMD non configuré (lanceur Schematron de l’opérateur requis).');
if (reasons.length) blocked(reasons);

const evidence = {
  status: 'running',
  format,
  fileSha256: sha256(file),
  xsdSha256: sha256(xsd),
  schematronSha256: sha256(schematron),
  checkedAt: new Date().toISOString(),
};

// 1) XSD — sans shell, arguments séparés.
const xsdCmd = process.env.AURION_XSD_VALIDATOR_CMD || 'xmllint';
const xsdRun = spawnSync(xsdCmd, ['--noout', '--schema', xsd, file], { encoding: 'utf8' });
if (xsdRun.error?.code === 'ENOENT') blocked([`validateur XSD introuvable : ${xsdCmd} (installez xmllint ou définissez AURION_XSD_VALIDATOR_CMD).`]);
if (xsdRun.status !== 0) {
  console.error(`ÉCHEC XSD (code ${xsdRun.status}) :`);
  console.error(String(xsdRun.stderr || xsdRun.stdout || '').slice(0, 2000));
  console.log(JSON.stringify({ ...evidence, status: 'xsd_failed' }, null, 2));
  process.exit(1);
}
console.log('✔ XSD : document valide contre le schéma fourni.');

// 2) Schematron — gabarit opérateur, sans shell (pas d'injection via les chemins).
const parts = schematronCmd.split(/\s+/).filter(Boolean)
  .map((part) => part.replaceAll('{file}', file).replaceAll('{schematron}', schematron));
const schRun = spawnSync(parts[0], parts.slice(1), { encoding: 'utf8' });
if (schRun.error?.code === 'ENOENT') blocked([`lanceur Schematron introuvable : ${parts[0]}.`]);
if (schRun.status !== 0) {
  console.error(`ÉCHEC Schematron (code ${schRun.status}) :`);
  console.error(String(schRun.stderr || schRun.stdout || '').slice(0, 2000));
  console.log(JSON.stringify({ ...evidence, status: 'schematron_failed' }, null, 2));
  process.exit(1);
}
console.log('✔ Schematron : aucune règle violée selon le lanceur fourni.');
console.log(JSON.stringify({ ...evidence, status: 'external_validation_passed_for_this_file' }, null, 2));
console.log('Portée : preuve limitée à ce fichier et à ces artefacts (empreintes ci-dessus).');
console.log('Elle ne vaut ni conformité globale d’Aurion, ni acceptation par une plateforme agréée.');
