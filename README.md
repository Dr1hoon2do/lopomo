# lopomo

휴대폰 브라우저에서 쓰는 로우폴리 3D 모델링 툴 (PC 에서도 된다). Vite + TypeScript + Three.js, 서버 없이 동작한다.

## 실행

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # 편집 연산과 파일 입출력 테스트
npm run build   # 타입 검사 후 dist/ 에 빌드
```

## 배포와 설치

`main` 에 올리면 GitHub Actions(`.github/workflows/static.yml`)가 테스트하고 빌드해서 정적 HTML 을 GitHub Pages 로 올린다.
저장소 Settings > Pages 의 Source 는 "GitHub Actions" 여야 한다. 브랜치 배포는 빌드 전 소스를 올려서 동작하지 않는다.

주소: https://dr1hoon2do.github.io/lopomo/

PWA 라서 브라우저 메뉴의 "홈 화면에 추가"로 설치하면 인터넷 없이도 열린다. 새 버전은 앱을 완전히 닫았다 다시 열면 바뀐다.

## 기능

- 기본 도형 추가, 이동·회전·크기 (화살표 끌기, PC 는 블렌더식 `G` `R` `S` + `X` `Y` `Z` + 숫자)
- 점·선·면 선택과 돌출, 삭제 (점·선은 지운 자리를 메운다), 면마다 색칠
- 면 나누기, 브러시 (끌기, 부드럽게, 한 바퀴 선 넣기)
- 대칭 편집 (한쪽을 만지면 반대쪽도), 대칭으로 맞추기, 건너편에 뒤집어 복제
- 실행 취소 200단계, 브라우저 자동 저장
- 터치 조작과 단축키는 보기 → 조작법에 있다. Y 가 위쪽이고 1 칸은 1 m 다.

| 형식 | 불러오기 | 내보내기 | 참고 |
|---|---|---|---|
| 프로젝트 `.lopomo.json` | O | O | 편집용 원본. 모든 것이 그대로 남는다 |
| GLB | O | O | glTF 는 한 파일에 다 든 것만 읽는다. Draco·Meshopt 압축은 못 읽는다 |
| FBX | O | O | |
| OBJ + MTL | O | O | 두 파일을 zip 하나로 내보낸다. 다각형 면이 유지된다. 색까지 읽으려면 두 파일을 함께 고른다 |
| STL | O | O | 색과 오브젝트 구분이 없다. Z 가 위쪽 |

불러온 모델은 회전과 크기가 점에 구워지고, 텍스처·뼈대·애니메이션은 버려진다.

## 구조

```
src/core/   메시(점 + 다각형 면)와 편집 연산, 상태와 실행 취소. 화면을 모른다
src/io/     형식별 입출력, 자동 저장
src/view/   3D 화면과 선택, G/R/S 조작, 브러시
src/ui/     패널과 스타일
src/main.ts 명령, 단축키, 마우스
```

화면은 세워 든 휴대폰이 기본이고 넓은 화면은 `style.css` 아래쪽 `@media` 에서 바꾼다. claude.ai 페이지로 열면 GLB·FBX 도 zip 으로 저장된다 (`src/io/save.ts`).

상태는 불변이다. 편집 연산은 새 메시를 돌려주고 `store.commit` 이 실행 취소 한 단계를 만든다.

## 다음 단계

베벨, 인셋, 점 병합, 면 채우기. 애니메이션은 그 뒤에 정한다.
