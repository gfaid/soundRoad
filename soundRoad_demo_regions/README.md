# soundRoad 지역별 점자블록 경로

점자블록의 위치를 알 수 있는 6개 구역(대전 2, 아산, 통영 2, 서울)에서 최단 경로와 점자블록 우선 경로를 비교합니다.

**연구용 데모이며 실제 보행에 사용하지 마세요.**

## 보기

`index.html`을 브라우저로 엽니다. 서버나 설치가 필요 없습니다. 배경 지도 그림만 인터넷을 쓰고, 없으면 저장된 길을 그립니다.

## 다시 만들기

```bash
pip install -r requirements.txt
```

```bash
python tools/build.py && python tools/train.py && python tools/bundle.py
```

| 위치 | 내용 |
| --- | --- |
| `tools/blocks.py` | 지역별 점자블록 원본 읽기 |
| `tools/build.py` | 보행망에 점자블록 구간을 붙여 `data/regions.json` 저장 |
| `tools/train.py` | 가중치 비교, `data/training.json` 저장 |
| `tools/bundle.py` | `web/`과 데이터를 합쳐 `index.html` 저장. `index.html`은 직접 고치지 않습니다 |
| `data/osm/` | OpenStreetMap 원본(2026-12-27, Overpass). 고치지 않습니다 |

## 계산 방식

- 비용 = 길이 × (1 + (점자블록 자료 없음 가중치 + 차도 혼합 가중치) × 자료가 없는 비율). 횡단보도는 길이 20m마다 고정 거리를 더합니다.
- 최단 거리의 1.3배를 넘으면 가중치를 절반씩 낮춥니다.
- 가중치는 무작위 이동 336건으로 고르고 144건으로 확인했습니다. 실제 보행 기록을 학습한 것이 아닙니다.
- 고르는 기준(평균 우회 10% 이하, 자료 없는 거리와 차도 혼합 거리의 합이 최소)은 제안입니다. 횡단보도 수는 기준에 넣지 않았습니다.

## 한계

- 대전 도안 외에는 보도 도형이 거의 없어 큰 도로의 중심선을 따라 계산합니다. 어느 쪽 보도인지 알 수 없습니다.
- 통영은 점 자료라 점마다 앞뒤 3m, 서울은 점자블록이 등록된 보도 칸의 범위로 추정합니다.
- 아산은 위치가 100m 넘게 어긋난 30개를 뺐습니다.
- 경기 광주, 밀양, 남해는 좌표가 없어 넣지 못했습니다.

## 출처

대전광역시, 아산시, 통영시 공공데이터, 서울 교통빅데이터플랫폼 T Data. © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. [Leaflet](https://leafletjs.com) 1.9.4.
