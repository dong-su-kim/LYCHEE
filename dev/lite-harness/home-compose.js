// 홈에서 새 글 쓰기: 컴퓨터는 홈 위 작성창, 휴대폰은 하단 메뉴의 작성 단추로 여는 창
// openHome(page) → 쓸 작성창의 선택자, writeHome(page, text) → 써서 게시
async function openHome(page) {
  if (await page.isVisible('.composer[data-key="home"] textarea')) return '.composer[data-key="home"]';
  if (!(await page.isVisible('#modal:not([hidden]) .composer'))) await page.click('.tabbar [data-act="compose"]');
  await page.waitForSelector('#modal:not([hidden]) .composer textarea');
  return '#modal .composer';
}
async function closeHome(page) {
  if (await page.isVisible('#modal:not([hidden]) [data-act="close"]')) await page.click('#modal:not([hidden]) [data-act="close"]');
}
async function writeHome(page, text) {
  const sel = await openHome(page);
  await page.fill(sel + ' textarea', text);
  await page.click(sel + ' [type=submit]');
  return sel;
}
module.exports = { openHome, closeHome, writeHome };
