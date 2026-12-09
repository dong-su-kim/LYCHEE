// Cloudflare Worker 하나로 설치한 사이트: 화면과 서버가 같은 주소라 고칠 것이 없습니다.
window.RP_SITE = {
  api: '/',
  backend: 'cf',
  // 내 도메인을 연결했다면 그 주소를 넣으면 다른 주소(xxx.workers.dev)로 들어와도 이 주소로 옮겨 갑니다(예: 'https://rp.example.com/').
  siteUrl: '',
};
