// 진짜 Apps Script는 요청마다 새로 실행돼서 전역 변수(읽어 둔 설정값 등)가 비어 있습니다.
// 하네스는 한 vm에서 계속 부르므로, 바깥에서 부르는 함수마다 '새 실행'처럼 읽어 둔 설정값을 비웁니다.
const vm = require('vm');
module.exports = function wrapExecutions(ctx) {
  const reset = vm.runInContext("(function () { PROPS_SNAP_ = null; if (typeof EXTRAS_SNAP_ !== 'undefined') EXTRAS_SNAP_ = null; })", ctx);
  Object.keys(ctx).forEach(k => {
    if (!/^(api|menu|do[A-Z]|setup$|dailyBackup$|runScheduledPosts$|include$)/.test(k) || typeof ctx[k] !== 'function') return;
    const f = ctx[k];
    ctx[k] = function () { reset(); return f.apply(this, arguments); };
  });
};
