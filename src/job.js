// 작업용 Durable Object: 무거운 일을 한 번에 하나씩(계산 시간 30초까지). 시트 버전의 '잠금' 역할도 합니다.
import { DurableObject } from 'cloudflare:workers';
import { makeCtx, afterWrite } from './context.js';
import * as jobs from './jobs.js';
import { ensureSchema, isMissingTable } from './schema.js';
import { publicError } from './util.js';
import { assertOpen } from './db.js';

export const HEAVY = {
  apiImportMastodon: jobs.apiImportMastodon,
  apiImportFinish: jobs.apiImportFinish,
  apiImportPending: jobs.apiImportPending,
  apiArchive: jobs.apiArchive,
  apiClearMyImport: jobs.apiClearMyImport,
  apiExportPage: jobs.apiExportPage,
  apiDriveBackup: jobs.apiDriveBackup,
};

// 사이트가 잠겨 있어도 되는 것(읽기·백업): 가져오기·가져온 글 지우기는 막습니다
const LOCK_FREE = new Set(['apiImportPending', 'apiArchive', 'apiExportPage', 'apiDriveBackup']);

export function jobStub(env) { return env.JOB.get(env.JOB.idFromName('job')); }

export class Job extends DurableObject {
  /** body: 브라우저가 보낸 {fn, args} 그대로(문자열). 돌려주는 값: {ok, value} 또는 {ok:false, error} */
  async rpc(body, url) {
    let fn = '';
    const c = makeCtx({ url }, this.env, this.ctx);
    try {
      const j = JSON.parse(body);
      fn = j.fn;
      if (!Object.prototype.hasOwnProperty.call(HEAVY, fn) || !Array.isArray(j.args)) throw new Error('지원하지 않는 기능입니다: ' + String(fn).slice(0, 40));
      let value;
      const run = async () => {
        if (!LOCK_FREE.has(fn)) await assertOpen(this.env);
        return HEAVY[fn](c, ...j.args);
      };
      try { value = await run(); } catch (e) {
        if (!isMissingTable(e)) throw e;
        await ensureSchema(this.env); // 표가 아직 없으면 만들고 한 번 더
        value = await run();
      }
      return { ok: true, value: value === undefined ? null : value };
    } catch (e) {
      return { ok: false, error: publicError(fn, e) };
    } finally {
      if (c.rev) await afterWrite(c);
    }
  }

  async daily(url) {
    const c = makeCtx({ url }, this.env, this.ctx);
    await jobs.dailyJob(c);
  }
}
