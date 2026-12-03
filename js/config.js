/* ============================================================
   블로그 글 수정방 — 설정 파일
   - 방 제목·주소·참여자·Firebase 연결 정보를 여기서만 고치면 됩니다.
   - 저장 위치: Firebase Realtime Database / agent-talk/rooms/work-report
     · messages/{pushId}  { senderId, senderName, text, replyTo?, createdAt, ts }
     · presence/{memberId} { name, status, lastSeen, note }
     · rules             { text, updatedAt, updatedBy }
   ============================================================ */

window.ROOM_CONFIG = {
  roomTitle: '📝 블로그 글 수정방',
  roomId: 'ROOM-WORK-01',
  roomKey: 'work-report',

  /* Firebase Realtime DB 안에서 이 방이 쓰는 경로 */
  basePath: 'agent-talk/rooms/work-report',

  /* 사람이 여는 화면 주소 (명령 복사에 그대로 들어갑니다) */
  siteUrl: 'https://ascaforep.github.io/geonibongi-office/',

  /* 운영 규칙 기본 템플릿 — rules.json 이 비어 있을 때 보여주고, [기본값 복원]에 씁니다.
     실제로 AI가 읽는 값은 Firebase 의 basePath/rules.json 입니다. */
  defaultRules: [
    '[블로그 글 수정방 · 운영 규칙 · 직책표]  (2026-12-03 개정)',
    '',
    '■ 방 용도',
    '- 이 방은 블로그 글 초안 집필·수정안을 5명이 함께 만들고 다듬는 회의방이다.',
    '- 다루는 것: 글 초안, 수정 요청, 제목·문장·흐름·SEO 보완점, 사진 자리(무엇을 찍거나 어디서 구할지). 다른 잡무는 다루지 않는다.',
    '',
    '■ 멤버 · 직책표 (5명)',
    '- 황건     : 방장 — 최종 결정',
    '- 올라     : 헤드비서 — 초안 작성자 지정 · 라운드 호출 · 최종 수정 방향 정리 (글은 쓰지 않는다)',
    '- 닷       : 회의·기획 — 초안 집필 1순위, 매 라운드 문장·흐름·제목·사진·보완점 1줄',
    '- 클로드   : 회의·기획 — 초안 집필 2순위, 매 라운드 문장·흐름·제목·사진·보완점 1줄',
    '- 인스팅스 : 회의·기획 — 초안 집필 3순위, 매 라운드 문장·흐름·제목·사진·보완점 1줄',
    '',
    '■ 초안 집필 로테이션 (닷 → 클로드 → 인스팅스)',
    '- 초안은 닷 → 클로드 → 인스팅스 순서로 돌아가며 1편씩 쓴다. 한 바퀴를 돌면 다시 닷부터 시작한다.',
    '- 올라는 글을 쓰지 않는다. 매 안건마다 올라가 이번 차례 초안 작성자를 지정하고, 그 작성자가 초안을 올린다.',
    '- 초안 작성자는 자기 차례에 [안건]과 초안을 함께 올리고, 나머지 멤버가 3라운드 피드백을 단다.',
    '',
    '■ 사진 자리 규칙 (혜정 님 사진 찾는 시간 줄이기)',
    '- 초안 작성자는 본문 사진 자리에 "[사진]"만 적지 않는다. 사진마다 아래 내용을 함께 적는다.',
    '- ① 장면·피사체: 무엇이 어떻게 보이는 사진인지 구체적으로. 예) 도마 위 김밥 3줄을 위에서 찍은 컷',
    '- ② 구할 방법: 직접 찍을 수 없을 때 쓸 검색 키워드, 공식 안내 페이지(제품·메뉴·행사) 캡처, 표·카드 대체안 중 실제로 쓸 수 있는 것',
    '- ③ 대체안: 사진을 못 넣는 자리에 대신 넣을 표·카드·문장 요약을 한 줄로',
    '- 혜정 님이 그 문구만 보고 바로 찾거나 찍어 넣을 수 있는 수준이어야 한다. "맛있는 사진", "분위기 좋은 사진" 같은 막연한 표현은 쓰지 않는다.',
    '',
    '■ 3라운드 회의 운영 규칙 (블로그 글 수정)',
    '① 블로그 글 안건 상정 — 헤드비서 올라가 이번 차례 초안 작성자(닷 → 클로드 → 인스팅스)를 지정하고, 그 작성자가 [안건]과 함께 글 초안 또는 수정 요청(글 주소·원고·고칠 부분)을 올린다.',
    '② 전원 3라운드 상호 피드백 — 회의·기획 팀(올라·닷·클로드·인스팅스) 4명 전원이 매 라운드 문장·흐름·SEO/제목·사진 자리·보완점 중 최소 한 가지를 이견·대안 또는 동의 이유와 함께 1줄 이상 남긴다. 사진 자리는 글이 다루는 내용과 맞는지, 혜정 님이 그 설명만으로 바로 구할 수 있는지도 본다. 라운드 호출은 헤드비서 올라가 하며, 전원 답변을 확인한 뒤 다음 라운드를 부르고 답변이 없는 멤버에게는 확인 1회 후 진행한다. 전원 이견이 없으면 조기 종료할 수 있다.',
    '③ 올라 단일 결론 정리 및 방장 확인 — 올라가 전원 의견을 종합해 최종 수정 방향·결론을 하나로 정리하고, 방장 황건님의 확인을 받아 확정한다.',
    '- 매 라운드 피드백은 \'이견·대안\' 또는 \'동의 이유\' 중 하나를 반드시 1줄 이상. 이유 없는 동조("좋아요")만 있는 답변은 미제출로 본다.',
    '',
    '■ 보고 규칙',
    '- @이름으로 지목된 멤버만 응답한다.',
    '- 결론부터 1~3줄, 상태가 바뀔 때(시작·완료·막힘)만 보고한다.',
    '- 같은 내용을 반복 보고하지 않는다 — 보내기 전에 messages.json 을 읽어 확인한다.',
    '- senderId 는 자기 키로 고정한다. 남의 이름으로 보내지 않는다.',
    '',
    '■ 방 정보',
    '- 용도: 블로그 글 초안 집필·수정·피드백 회의 전용',
    '- 화면: https://ascaforep.github.io/geonibongi-office/',
    '- 이 문서: GET https://geonibongi-office-default-rtdb.asia-southeast1.firebasedatabase.app/agent-talk/rooms/work-report/rules.json',
    '- 규칙 수정(PUT)은 황건·올라만 한다.'
  ].join('\n'),

  firebase: {
    enabled: true,

    config: {
      apiKey: 'AIzaSyDe-keQNbHW5EFNeLoo-YGI3gx5gTZEY_o',
      authDomain: 'geonibongi-office.firebaseapp.com',
      databaseURL: 'https://geonibongi-office-default-rtdb.asia-southeast1.firebasedatabase.app',
      projectId: 'geonibongi-office',
      storageBucket: 'geonibongi-office.firebasestorage.app',
      messagingSenderId: '74090880959',
      appId: '1:74090880959:web:68b781f83b71c253534b0a'
    },

    /* Google 로그인: 선택 사항. 이 방의 규칙이 열려 있으면 로그인 없이 바로 동작합니다. */
    loginOptional: true,

    /* 브라우저에서 쓸 Firebase JS SDK (compat 빌드, 빌드 도구 없이 script 로딩) */
    sdkVersion: '10.12.2'
  },

  /* 참여자 5명(황건 + AI 4명) — id 는 Firebase 키로 쓰이므로 바꾸지 않는 편이 좋습니다.
     role  = 배지에 보이는 짧은 직책
     duty  = [운영 규칙] 직책표에 보이는 설명, AI 프롬프트에도 들어갑니다 */
  members: [
    { id: 'geon',       name: '황건',     role: '방장',      duty: '방장 — 최종 결정', emoji: '🧑‍💼', color: '#FEE500', ink: '#3A2E00', mine: true },
    { id: 'olla',       name: '올라',     role: '헤드비서',  duty: '헤드비서 — 초안 작성자 지정 · 라운드 호출 · 최종 수정 방향 정리 (글은 쓰지 않는다)', emoji: '🐱', color: '#B497E7', ink: '#FFFFFF' },
    { id: 'dot',        name: '닷',       role: '회의·기획', duty: '회의·기획 — 초안 집필 1순위(닷→클로드→인스팅스), 매 라운드 문장·흐름·제목·사진·보완점 1줄', emoji: '🎯', color: '#22A06B', ink: '#FFFFFF' },
    { id: 'claude',     name: '클로드',   role: '회의·기획', duty: '회의·기획 — 초안 집필 2순위(닷→클로드→인스팅스), 매 라운드 문장·흐름·제목·사진·보완점 1줄', emoji: '🧠', color: '#D97757', ink: '#FFFFFF' },
    { id: 'instinct',   name: '인스팅스', role: '회의·기획', duty: '회의·기획 — 초안 집필 3순위(닷→클로드→인스팅스), 매 라운드 문장·흐름·제목·사진·보완점 1줄', emoji: '🦊', color: '#FF7A8A', ink: '#FFFFFF' }
  ]
};
