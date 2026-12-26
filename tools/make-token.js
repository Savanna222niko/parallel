/* parallel — MusicKit Developer Token 一键生成
 * 前提：你有 Apple Developer 账号，并在后台创建了 MusicKit 密钥：
 *   https://developer.apple.com/account/resources/authkeys/list
 *   勾选 Media Services (MusicKit)，下载 AuthKey_XXXXXXXXXX.p8
 * 用法：
 *   1. 把 .p8 文件放到本目录（tools/）
 *   2. 编辑 token-config.json：填 teamId（账号页右上角）、keyId（密钥页面的 Key ID）、keyFile（.p8 文件名）
 *   3. 双击「scripts\生成AppleMusic令牌.bat」，然后重启 parallel
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = __dirname;
let cfg;
try {
  cfg = JSON.parse(fs.readFileSync(path.join(dir, 'token-config.json'), 'utf8'));
} catch {
  console.error('缺少 tools/token-config.json，请先填写 teamId / keyId / keyFile');
  process.exit(1);
}
if (!cfg.teamId || !cfg.keyId || !cfg.keyFile) {
  console.error('token-config.json 中 teamId / keyId / keyFile 不能为空');
  process.exit(1);
}
let key;
try {
  key = fs.readFileSync(path.join(dir, cfg.keyFile));
} catch {
  console.error('找不到密钥文件 tools/' + cfg.keyFile + '，请把 .p8 放进来');
  process.exit(1);
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const header = b64({ alg: 'ES256', kid: cfg.keyId, typ: 'JWT' });
const payload = b64({ iss: cfg.teamId, iat: now, exp: now + 150 * 24 * 3600 }); // 苹果上限约 6 个月
let token;
try {
  const sig = crypto.sign('sha256', Buffer.from(header + '.' + payload), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  token = header + '.' + payload + '.' + sig;
} catch (e) {
  console.error('签名失败，请确认 .p8 文件正确：' + e.message);
  process.exit(1);
}

const settingsPath = path.join(process.env.APPDATA, 'parallel', 'settings.json');
let s = {};
try { s = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch { /* new */ }
s.amToken = token;
fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
fs.writeFileSync(settingsPath, JSON.stringify(s));
console.log('✅ Token 已生成并写入 parallel 设置（有效期约 150 天）。');
console.log('请重启 parallel，然后到 Apple Music 页点「连接 Apple ID 并同步资料库」。');