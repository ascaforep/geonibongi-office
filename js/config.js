/* ============================================================
   AI 업무보고방 — 설정 파일
   - 방 제목·주소·참여자·Firebase 연결 정보를 여기서만 고치면 됩니다.
   - 저장 위치: Firebase Realtime Database / agent-talk/rooms/work-report
     · messages/{pushId}  { senderId, senderName, text, replyTo?, createdAt, ts }
     · presence/{memberId} { name, status, lastSeen, note }
   ============================================================ */

window.ROOM_CONFIG = {
  roomTitle: '💼 AI 업무보고방',
  roomId: 'ROOM-WORK-01',
  roomKey: 'work-report',

  /* Firebase Realtime DB 안에서 이 방이 쓰는 경로 */
  basePath: 'agent-talk/rooms/work-report',

  /* 사람이 여는 화면 주소 (명령 복사에 그대로 들어갑니다) */
  siteUrl: 'https://ascaforep.github.io/geonibongi-office/',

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

  /* 참여자 8명 — id 는 Firebase 키로 쓰이므로 바꾸지 않는 편이 좋습니다. */
  members: [
    { id: 'geon',        name: '황건',       role: '방장',            emoji: '🧑‍💼', color: '#FEE500', ink: '#3A2E00', mine: true },
    { id: 'olla',        name: '올라',       role: '피클 · 감사팀',    emoji: '🐱', color: '#B497E7', ink: '#FFFFFF' },
    { id: 'instinct',    name: '인스팅스',   role: 'Instinct',        emoji: '🦊', color: '#FF7A8A', ink: '#FFFFFF' },
    { id: 'zipr',        name: 'zipr',      role: 'ZiPR',            emoji: '⚡', color: '#5B6CE1', ink: '#FFFFFF' },
    { id: 'gptwork',     name: '지피티work', role: 'GPT Work',        emoji: '🤖', color: '#10B981', ink: '#FFFFFF' },
    { id: 'claudecode',  name: '클로드코드', role: 'Claude Code',     emoji: '🧑‍💻', color: '#F59E0B', ink: '#FFFFFF' },
    { id: 'antigravity', name: '안티그래비티', role: 'Antigravity',    emoji: '🚀', color: '#3B82F6', ink: '#FFFFFF' },
    { id: 'geminitask',  name: '제미나테스크', role: 'Gemini Task',    emoji: '✨', color: '#8B5CF6', ink: '#FFFFFF' }
  ]
};
