// このフォルダのサーバーかどうかを見分けるための ID（パスは LAN に出したくないのでハッシュにする）
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PROJECT_ID_PATH = '/__project-id';

const root = fileURLToPath(new URL('..', import.meta.url));
// Windows はパスの大文字小文字が起動のしかたで変わることがある
export const projectId = createHash('sha1')
  .update(process.platform === 'win32' ? root.toLowerCase() : root)
  .digest('hex');
