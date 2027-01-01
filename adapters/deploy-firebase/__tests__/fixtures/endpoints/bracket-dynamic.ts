// Fixtura SEC-GATE-1 (N3): namespace import a dynamický přístup `https[name]` → sken endpoint nenajde, ale import tvůrce vidí → červená (d).
import * as https from 'firebase-functions/v2/https';

const name = 'onRe' + 'quest';
export const fixtureDynamic = https[name]({ region: 'europe-west1' }, async (req, res) => { res.end(); });
