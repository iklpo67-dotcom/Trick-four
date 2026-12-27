/**
 * 앱 내 약관·정책 문서 (설정 화면의 "약관 및 정책" 시트에서 표시)
 *
 * 저장소 docs/PRIVACY_POLICY.md · docs/TERMS_OF_SERVICE.md 와 같은 내용을 앱 표시용으로 요약·정리한 것이다.
 * 문구를 바꿀 때는 두 곳(docs/*.md 와 이 파일)을 함께 맞춘다.
 * 상표·저작권 안전: 원작 상표·문양 명칭을 쓰지 않고 자체 명칭(트릭포/TrickFour, 해·달·별·구름)을 사용한다.
 */

export type LegalDocumentKey = 'terms' | 'privacy' | 'licenses';

export interface LegalSection {
  heading: string;
  paragraphs?: readonly string[];
  items?: readonly string[];
}

export interface LegalDocument {
  key: LegalDocumentKey;
  title: string;
  icon: string;
  updatedAt: string;
  summary: string;
  sections: readonly LegalSection[];
}

export const LEGAL_DOCUMENT_ORDER: readonly LegalDocumentKey[] = ['terms', 'privacy', 'licenses'];

const CONTACT_EMAIL = '[연락처 이메일]';
const OPERATOR = '[운영자명]';
const EFFECTIVE_DATE = '2026-12-27';

export const LEGAL_DOCUMENTS: Readonly<Record<LegalDocumentKey, LegalDocument>> = {
  terms: {
    key: 'terms',
    title: '이용약관',
    icon: '📜',
    updatedAt: EFFECTIVE_DATE,
    summary: `${OPERATOR}가 제공하는 트릭포(TrickFour) 무료 카드게임 서비스의 이용 조건입니다.`,
    sections: [
      {
        heading: '1. 목적과 적용',
        paragraphs: [
          '이 약관은 운영자(이하 "운영자")가 제공하는 4인 2:2 팀 카드게임 서비스 "트릭포(TrickFour)"(이하 "서비스")의 이용 조건과 절차, 이용자와 운영자의 권리·의무를 정합니다.',
          '서비스는 지인·커뮤니티를 위한 무료 서비스이며, 별도 유료 결제나 확률형 아이템을 제공하지 않습니다.',
        ],
      },
      {
        heading: '2. 계정과 게스트 이용',
        items: [
          '이용자는 별도 가입 없이 게스트로 연습·대전을 시작할 수 있으며, 닉네임은 1~24자로 설정할 수 있습니다.',
          '계정(로그인)을 연결하는 경우 본인 명의의 수단으로 이용하고, 계정 정보를 타인에게 양도·대여할 수 없습니다.',
          '게스트 데이터는 기기와 서버에 저장되며, 기기를 변경하거나 데이터를 삭제하면 복구할 수 없습니다.',
        ],
      },
      {
        heading: '3. 서비스 내용',
        items: [
          'AI 봇 3명과의 오프라인 연습, 초대 코드 친선 방(4인), 일반전·랭크전 랜덤 매칭, 랭킹(MMR)과 전적 조회를 제공합니다.',
          '랭크전은 Elo 방식으로 점수가 변동하며, 진행 중 탈주하거나 연결이 끊겨 AI 봇이 대리 완주한 경우 탈주 페널티가 적용됩니다.',
          '서비스는 사정에 따라 기능을 변경·중단할 수 있으며, 중요한 변경은 서비스 내 공지로 안내합니다.',
        ],
      },
      {
        heading: '4. 이용자의 주의 의무 (부정행위·탈주 금지)',
        items: [
          '자동화 프로그램, 매크로, 변조된 앱·클라이언트, 버그 악용으로 게임 결과나 랭킹을 조작하는 행위',
          '팀원·상대와 미리 짜고 결과를 조작(담합)하거나, 다중 계정으로 순위를 올리는 행위',
          '매너 없는 반복 탈주·잠수로 다른 이용자의 게임 진행을 방해하는 행위',
          '다른 이용자를 비하·혐오·괴롭히는 닉네임이나 문구를 사용하는 행위',
          '위 행위가 확인되면 운영자는 경고·전적 무효 처리·이용 제한 등의 조치를 취할 수 있습니다.',
        ],
      },
      {
        heading: '5. 서비스 중단과 면책',
        paragraphs: [
          '운영자는 점검·장애·통신망 문제·천재지변 등 불가피한 사유로 서비스가 일시 중단될 수 있으며, 중단으로 발생한 손해에 대해 고의 또는 중과실이 없는 한 책임을 지지 않습니다.',
          '서비스는 무료로 제공되며, 이용자 기기의 네트워크 환경·기기 성능·앱 스토어 정책 변경으로 인한 이용 불편에 대해서는 책임을 지지 않습니다.',
          '이용자 간 분쟁 또는 이용자의 귀책으로 발생한 손해는 해당 이용자가 책임집니다.',
        ],
      },
      {
        heading: '6. 지적재산권과 브랜딩',
        paragraphs: [
          '서비스의 이름(트릭포/TrickFour), 4문양(해·달·별·구름), 특수패 표기(참새·개·봉황·용), 카드 디자인·아이콘·아트·규칙 문안은 운영자가 자체 제작한 것이며 운영자에게 권리가 있습니다.',
          '이용자는 운영자의 사전 서면 동의 없이 서비스의 콘텐츠를 복제·배포·상업적으로 이용할 수 없습니다.',
        ],
      },
      {
        heading: '7. 계정 삭제와 이용 종료',
        paragraphs: [
          '이용자는 언제든지 앱의 설정 → 계정 삭제에서 서버 계정과 이 기기의 데이터를 삭제할 수 있습니다.',
          '계정 삭제 시 레이팅·전적 이력·프로필은 즉시 파기되고, 매치 참가 기록은 개인을 식별할 수 없도록 익명화됩니다.',
        ],
      },
      {
        heading: '8. 약관 변경과 준거법',
        paragraphs: [
          '운영자는 필요할 때 약관을 개정할 수 있으며, 개정 내용과 시행일을 앱 또는 서비스 내에 사전에 알립니다.',
          '이 약관은 대한민국 법률에 따라 해석·적용되며, 분쟁은 운영자와 이용자 간 성실한 협의로 해결합니다.',
        ],
      },
      {
        heading: '9. 문의',
        paragraphs: [`문의처: ${CONTACT_EMAIL} · 시행일: ${EFFECTIVE_DATE}`],
      },
    ],
  },

  privacy: {
    key: 'privacy',
    title: '개인정보처리방침',
    icon: '🔒',
    updatedAt: EFFECTIVE_DATE,
    summary: '트릭포가 수집하는 정보, 이용 목적, 보관 기간, 계정 삭제 방법을 안내합니다.',
    sections: [
      {
        heading: '1. 수집하는 정보',
        items: [
          '게스트 이용: 닉네임, 기기에 저장되는 세션 토큰(게스트 식별자), 서버가 발급한 게스트 ID',
          '계정 연결 시: 계정 식별자, 닉네임, 로그인 제공자 정보', 
          '게임 활동: 매치 기록(모드·점수·라운드 수·참가 좌석·탈주 여부), MMR·판수·승수, 레이팅 변동 이력',
          '기기 설정: 서버 주소, 진동·효과 옵션 (기기에만 저장)',
          '서비스 운영 로그: 접속 시각·요청 오류 등 장애 대응에 필요한 최소한의 기록 (개인을 식별하지 않는 형태)',
        ],
      },
      {
        heading: '2. 수집·이용 목적',
        items: [
          '게임 진행과 매칭(초대 코드 방·랜덤 매칭·AI 봇 대리)',
          '랭크 점수(MMR) 정산과 랭킹·전적 표시',
          '부정행위·탈주 대응 및 서비스 안정성 확보(장애 분석)',
          '이용자 문의 응대와 계정 삭제 처리',
        ],
      },
      {
        heading: '3. 보관 기간과 파기',
        items: [
          '프로필·레이팅·레이팅 이력: 계정 삭제 시 즉시 파기',
          '매치 참가 기록: 계정 삭제 시 개인 식별 정보를 지우고 "탈퇴한 사용자"로 익명화하여 전적 통계의 무결성만 유지',
          '기기 내 데이터: 앱의 계정 삭제 또는 앱 삭제 시 함께 삭제',
          '법령에서 보존을 요구하는 기록이 있는 경우 해당 기간 동안 분리 보관 (현재 유료 결제가 없어 해당하는 거래 기록 없음)',
        ],
      },
      {
        heading: '4. 제3자 제공과 처리 위탁',
        paragraphs: [
          '운영자는 이용자의 개인정보를 제3자에게 판매하거나 광고 목적으로 제공하지 않습니다.',
          '서비스 제공을 위해 아래 클라우드 사업자에게 처리를 위탁하며, 위탁 범위는 데이터 저장·호스팅에 한정됩니다.',
        ],
        items: [
          '데이터베이스·인증: Supabase (PostgreSQL 데이터 저장, 접속 인증)',
          '게임 서버 호스팅: Fly.io 또는 Render (실시간 WebSocket 서버 운영)',
          '국외 이전: 위 사업자의 해외 리전(예: 싱가포르·일본·미국)에 데이터가 저장·처리될 수 있으며, 이전 목적은 서비스 제공과 동일합니다.',
        ],
      },
      {
        heading: '5. 이용자의 권리',
        items: [
          '이용자는 자신의 정보 열람·정정·삭제를 요청할 수 있으며, 앱의 설정 → 계정 삭제로 직접 삭제할 수 있습니다.',
          '앱을 삭제하면 기기에 저장된 데이터가 삭제됩니다. 서버 데이터 삭제는 앱 내 계정 삭제 또는 아래 문의처로 요청하세요.',
        ],
      },
      {
        heading: '6. 계정 삭제 방법',
        items: [
          '앱: 설정 화면 → 계정 삭제 → "계정 및 데이터 삭제" → 확인',
          '요청 즉시 서버의 레이팅·레이팅 이력·프로필이 파기되고, 매치 참가 기록은 익명화됩니다.',
          '삭제 후에는 같은 닉네임으로 다시 가입해도 새 계정으로 시작하며 MMR은 1200부터 시작합니다.',
          '앱에 접근할 수 없는 경우: 아래 문의처로 계정 삭제를 요청할 수 있습니다.',
        ],
      },
      {
        heading: '7. 아동의 개인정보',
        paragraphs: [
          '서비스는 만 14세 미만 이용자의 계정 가입을 권장하지 않으며, 만 14세 미만 아동의 가입이 확인되면 법정대리인 동의를 확인하거나 계정을 삭제합니다.',
        ],
      },
      {
        heading: '8. 안전성 확보 조치',
        items: [
          '통신 구간 암호화(HTTPS/WSS)',
          '데이터베이스 쓰기 권한을 게임 서버(service role)로 제한하고, 일반 사용자는 읽기만 허용(행 수준 보안)',
          '세션 토큰은 기기의 보안 저장소에 보관',
        ],
      },
      {
        heading: '9. 처리방침의 변경과 문의',
        paragraphs: [
          `이 방침이 변경되면 시행일과 변경 내용을 앱 내에 알립니다. 개인정보 보호 책임자 및 문의처: ${CONTACT_EMAIL} · 시행일: ${EFFECTIVE_DATE}`,
        ],
      },
    ],
  },

  licenses: {
    key: 'licenses',
    title: '오픈소스 라이선스',
    icon: '🧩',
    updatedAt: EFFECTIVE_DATE,
    summary: '트릭포 앱과 서버가 사용하는 오픈소스 소프트웨어와 라이선스 목록입니다.',
    sections: [
      {
        heading: '앱 (Expo / React Native)',
        items: [
          'expo ~58.1.5 — MIT',
          'expo-clipboard ~58.0.4 — MIT',
          'expo-secure-store ~58.0.4 — MIT',
          'expo-status-bar ~58.0.6 — MIT',
          '@expo/metro-runtime ~58.0.19 — MIT',
          'react 19.3.0 · react-dom 19.3.0 — MIT',
          'react-native 0.88.2 — MIT',
          'react-native-safe-area-context ~5.11.1 — MIT',
          'react-native-web ~0.21.4 — MIT',
        ],
      },
      {
        heading: '서버 · 공유 게임 엔진',
        items: [
          'ws ^8.23.4 — MIT',
          'Node.js (런타임) — MIT',
          'Vitest ^5.1.2 · TypeScript (개발 도구) — MIT / Apache-2.0',
          '@trickfour/game-engine — 운영자 자체 제작 (UNLICENSED)',
        ],
      },
      {
        heading: '이미지 · 콘텐츠',
        items: [
          '앱 아이콘·적응형 아이콘·스플래시·파비콘 — 운영자 자체 제작 (스크립트: apps/mobile/scripts/generate_brand_assets.py)',
          '4문양(해·달·별·구름)과 특수패 표기(참새·개·봉황·용) — 운영자 자체 디자인, 원작 게임의 상표·일러스트 미사용',
        ],
      },
      {
        heading: '라이선스 전문 안내',
        paragraphs: [
          'MIT 라이선스 소프트웨어는 저작권 고지와 허가 고지를 유지하는 조건으로 자유롭게 사용·복제·수정·배포할 수 있으며, 보증은 제공되지 않습니다.',
          '전체 저작권 고지가 필요하면 저장소의 각 패키지 LICENSE 파일과 package-lock.json을 참고하세요.',
        ],
      },
    ],
  },
};

export function getLegalDocument(key: LegalDocumentKey): LegalDocument {
  return LEGAL_DOCUMENTS[key];
}
