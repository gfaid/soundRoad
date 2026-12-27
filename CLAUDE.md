# soundRoad_project 작업 규칙

시각장애인 음성 보행 안내 앱을 시작으로, 이후 작업의 이력·현황·지식을 함께 관리하는 폴더다.

기록은 [llm-wiki](wiki/sources/llm-wiki.md) 원칙을 따른다. 지식은 질문할 때마다 다시 찾지 않고 위키에 한 번 정리해 계속 최신으로 유지한다. 사용자는 자료를 고르고 질문하며, AI는 요약, 연결, 갱신을 맡는다.

## 세 계층

1. 원본: `raw/`, `soundRoad_demo_A/data/raw/`, `soundRoad_demo_A/data/osm/`. 읽기만 하고 수정하지 않는다.
2. 위키: `wiki/`. AI가 작성하고 관리한다.
   - `index.md`: 모든 페이지의 링크와 한 줄 요약
   - `overview.md`: 현재 결론과 열린 질문
   - `sources/`: 원본 하나당 요약 한 페이지
   - `entities/`: 장소, 서비스, 기관
   - `concepts/`: 여러 작업에 쓰이는 개념과 데이터
   - `projects/`: 프로젝트별 페이지
   - `analyses/`: 다시 쓸 만한 질문과 답
3. 규칙: 이 문서. 바꿀 때는 사용자에게 알린다.

기록 파일 두 개를 함께 쓴다.

- `history.md`: 시간순 로그. 새 항목만 추가하고 지난 항목은 고치지 않는다.
- `stats.md`: 프로젝트별 현재 상태. 항상 최신 내용으로 덮어쓴다.

## 작업 절차

- 시작: `stats.md`와 `wiki/index.md`를 먼저 읽고 필요한 페이지만 연다.
- 수집(ingest): 새 자료가 오면
  1. 원본을 `raw/`에 저장한다. 저장할 수 없으면 링크와 확인 날짜를 남긴다.
  2. `wiki/sources/`에 요약 페이지를 만든다.
  3. 관련된 대상, 개념, 프로젝트 페이지를 고친다. 기존 내용과 어긋나면 양쪽 출처를 함께 적는다.
  4. 결론이 바뀌면 `overview.md`를, 페이지가 늘면 `index.md`를 고친다.
  5. `history.md`에 남긴다.
- 질의(query): `index.md`에서 페이지를 찾아 출처와 함께 답한다. 다시 쓸 만한 답은 `analyses/`에 저장하고 로그에 남긴다. 단순한 답은 남기지 않는다.
- 점검(lint): 요청을 받거나 수집을 마치면 `python tools/wiki_lint.py`로 끊긴 링크, 고립된 페이지, 목록 누락, 머리말을 검사한다. 모순, 낡은 정보, 페이지가 없는 개념, 자료의 빈틈은 직접 읽고 보고한다.
- 종료: `history.md`에 항목을 추가하고 `stats.md`를 갱신한다.

## 작성 규칙

- 확정된 결정과 제안을 구분해 `확정`, `제안`으로 표시한다. 사용자가 확인하지 않은 내용은 `제안`이다.
- 위키의 사실에는 출처를 단다. 확인하지 못한 내용은 "미확인"이라고 쓴다.
- 날짜는 `YYYY-MM-DD`로 쓴다.
- 위키 페이지는 머리말로 시작한다(`index.md` 제외). `type`은 overview, source, entity, concept, project, analysis 중 하나이고, `sources`는 근거로 쓴 원본의 수다.

```
---
type: concept
updated: YYYY-MM-DD
sources: 2
---
```

- 페이지끼리는 상대 경로 링크로 잇고, 모든 페이지는 `index.md` 외의 페이지에서도 한 번 이상 연결한다.
- `history.md` 항목 형식. 종류는 ingest, query, lint, build, decision 중 하나다. 최근 항목은 `grep "^## " history.md | tail -5`로 본다.

```
## [YYYY-MM-DD] 종류 | 프로젝트 | 제목
- 한 일:
- 결정:
- 다음:
```

## 저장 위치

- GitHub 저장소 `gfaid/soundRoad`에서 작업하고, 코드에 유효한 변경이 생기면 Google Drive와 동기화한다.
- Google Drive와 PC 로컬 폴더에 함께 보관한다.
- `.git` 저장소는 Drive 동기화 폴더 밖에 둔다.
