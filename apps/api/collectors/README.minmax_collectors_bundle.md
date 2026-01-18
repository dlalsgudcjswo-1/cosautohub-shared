# MinMax Collectors Bundle (Double-click Runner)

이 ZIP은 업로드된 `.py` 스크립트들은 **수정 없이 그대로** 포함하고,
API 키만 `config.json`에서 관리하며, `run_all`로 **한 번에 실행**할 수 있게 묶어둔 패키지입니다.

## 구성
- `scripts/` : 원본 스크립트(그대로)
- `config.json` : API 키 + 실행 파라미터(여기만 수정)
- `run_all.py` : 전체 실행 런처(출력 폴더 1곳으로 모음)
- `run_all_windows.bat` : Windows 더블클릭용
- `run_all_mac.command` : macOS 더블클릭(또는 터미널)용
- `requirements.txt`

## 사용법 (공통)
1) Python 3.9+ 설치
2) `config.json`에 API 키 입력
3) 실행
   - Windows: `run_all_windows.bat` 더블클릭
   - macOS: `run_all_mac.command` 더블클릭 (보안 설정상 실행이 막히면 터미널에서 실행)

## 출력
- 기본: `output/run_<YYYYmmdd_HHMMSS>/`
- 각 수집기별로 하위 폴더에 결과가 저장됩니다.
- 전체 표준출력/에러 로그는 `output/run_.../logs/`에 저장됩니다.

## 주의
- 일부 job은 해당 API 키가 없으면 자동으로 skip 됩니다(로그에 이유가 기록됩니다).
- 원본 스크립트 자체는 여전히 환경변수 기반이지만, 런처가 실행 시점에 env를 주입하므로 사용자는 `config.json`만 관리하면 됩니다.
