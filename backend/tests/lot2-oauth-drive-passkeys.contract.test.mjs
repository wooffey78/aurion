import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');

// Lot 2 du cahier (points 19, 20, 21 et 7) : OAuth Google, Google Drive, passkeys, secrets.

test('point 7 : aucun nom de variable ni chemin interne exposé à l’utilisateur', () => {
  const mailbox = read('../../assets/js/pages/mailbox.js');
  assert.doesNotMatch(mailbox, /backend\/\.env|missingConfiguration|GOOGLE_CLIENT_SECRET|GOOGLE_TOKEN_ENCRYPTION_KEY|Render → Environment/);
  for (const p of ['../src/services/google.ts', '../src/services/cloud-drive.ts', '../src/routes/integrations.ts', '../src/routes/cloud.ts']) {
    assert.doesNotMatch(read(p), /missingConfiguration/, p);
  }
  // Les diagnostics n'exposent que l'état, jamais les valeurs.
  assert.match(read('../src/services/google.ts'), /state:missing\.length===0\?'connection_required':'not_configured'/);
  assert.match(read('../src/services/cloud-drive.ts'), /state: missing\.length === 0 \? 'connection_required' : 'not_configured'/);
});

test('point 20 : Gmail/Agenda — state à usage unique atomique, PKCE S256, consentement refusé géré, scopes vérifiés', () => {
  const routes = read('../src/routes/integrations.ts');
  assert.match(routes, /delete from google_oauth_states where state=\$1 and expires_at>now\(\) returning organization_id/);
  assert.doesNotMatch(routes, /select organization_id from google_oauth_states/);
  assert.match(routes, /code_challenge|codeChallenge/);
  assert.match(routes, /aurion_google_oauth/);
  assert.match(routes, /httpOnly:true/);
  assert.match(routes, /if\(q\.error\|\|!q\.code\)/);
  assert.match(routes, /getToken\(\{code:String\(q\.code\),codeVerifier:transaction\.codeVerifier\}\)/);
  const google = read('../src/services/google.ts');
  assert.match(google, /code_challenge_method:'S256'/);
  assert.match(google, /include_granted_scopes:false/);
  assert.match(google, /GOOGLE_SCOPE_REFUSED/);
  // Séparation des usages : le flux Gmail/Agenda ne demande aucun scope Drive, et inversement.
  assert.doesNotMatch(google, /auth\/drive/);
  assert.doesNotMatch(read('../src/services/cloud-drive.ts'), /gmail|auth\/calendar/);
});

test('point 20 : connexion Aurion par Google — nonce OIDC généré, envoyé et vérifié, PKCE conservé', () => {
  const auth = read('../src/routes/auth.ts');
  assert.match(auth, /const nonce=crypto\.randomBytes\(32\)/);
  assert.match(auth, /state, nonce,/);
  assert.match(auth, /identity\.nonce!==transaction\.nonce/);
  assert.match(auth, /code_challenge:codeChallenge, code_challenge_method:CodeChallengeMethod\.S256/);
  assert.match(auth, /scope:\['openid','email','profile'\]/);
});

test('point 19 : Drive — PKCE S256 lié au state, scope minimal drive.file, état réel sans jeton utilisable', () => {
  const routes = read('../src/routes/cloud.ts');
  assert.match(routes, /aurion_cloud_oauth/);
  assert.match(routes, /exchangeCode\(String\(q\.code \|\| ''\), transaction\.codeVerifier\)/);
  assert.match(routes, /delete from cloud_oauth_states where state=\$1 and expires_at>now\(\) returning/);
  const drive = read('../src/services/cloud-drive.ts');
  assert.match(drive, /code_challenge_method', 'S256'/);
  assert.match(drive, /code_verifier: codeVerifier/);
  assert.match(drive, /DRIVE_SCOPES = \[DRIVE_SCOPE\]/);
  assert.match(drive, /auth\/drive\.file/);
  assert.match(drive, /'connection_required' : row\.status/);
  assert.match(drive, /CLOUD_SCOPE_REFUSED/);
});

test('points 7/19 : aucune synchronisation présentée comme active sans cloud connecté', () => {
  const sync = read('../../assets/js/core/cloud-sync.js');
  assert.match(sync, /api\.cloudStatus\(\)/);
  assert.match(sync, /if\(cloud\?\.status!=='connected'\)return;/);
});

test('point 21 : passkeys — challenges à usage unique, excludeCredentials, enrôlement desktop, aucune donnée biométrique', () => {
  const webauthn = read('../src/services/webauthn.ts');
  assert.match(webauthn, /delete from webauthn_challenges where challenge=\$1 and purpose='authentication' and expires_at>now\(\) returning challenge/);
  assert.match(webauthn, /delete from webauthn_challenges where user_id=\$1 and purpose='registration' and expires_at>now\(\) returning challenge/);
  assert.match(webauthn, /excludeCredentials:existing\.map/);
  assert.match(webauthn, /WEBAUTHN_RP_ID/);
  assert.match(webauthn, /WEBAUTHN_COUNTER_REPLAY/);
  assert.doesNotMatch(webauthn, /fingerprint|biometric_data|face_image/i);
  const account = read('../../assets/js/pages/dash/account.js');
  assert.match(account, /supportsWebAuthn\(\)/);
  assert.doesNotMatch(account, /button\.hidden=!isMobileDevice\(\)/);
  assert.match(account, /excludeCredentials:\(options\.excludeCredentials\|\|\[\]\)/);
  const device = read('../../assets/js/core/device.js');
  assert.match(device, /if\(!supportsWebAuthn\(\)\|\|typeof window\.PublicKeyCredential\.isConditionalMediationAvailable/);
});
