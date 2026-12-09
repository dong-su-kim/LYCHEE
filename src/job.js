// 작업용 Durable Object: 무거운 일을 한 번에 하나씩(계산 시간 30초까지). 시트 버전의 '잠금' 역할도 합니다.
import { DurableObject } from 'cloudflare:workers';
import { makeCtx, afterWrite } from './context.js';
import * as jobs from './jobs.js';
import { ensureSchema, isMissingTable } from './schema.js';
import { publicError } from './util.js';

export const HEAVY = {
  apiImportMastodon: jobs.apiImportMastodon,
  apiImportFinish: jobs.apiImportFinish,
  apiImportPending: jobs.apiImportPending,
  apiArchive: jobs.apiArchive,
  apiClearMyImport: jobs.apiClearMyImport,
  apiExportPage: jobs.apiExportPage,
  apiDriveBackup: jobs.apiDriveBackup,
};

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
      try { value = await HEAVY[fn](c, ...j.args); } catch (e) {
        if (!isMissingTable(e)) throw e;
        await ensureSchema(this.env); // 표가 아직 없으면 만들고 한 번 더
        value = await HEAVY[fn](c, ...j.args);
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
