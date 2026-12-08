# Vendored algorithm provenance

Third-party code copied verbatim from the ThisWay repository so that `face/`
can run as a standalone project. Nothing in this directory was modified; the
copies are byte-identical to the upstream files.

| Field | Value |
| --- | --- |
| Upstream repository | <https://github.com/Ivanluv555/ThisWay> |
| Commit | `bde098a2ea3a96b82de076a127ee363e259b3c37` |
| Commit subject | `feat: Add a description for non-Spring dependencies.` |
| Commit date | 2026-11-09 16:07:57 +0800 |
| License | Apache-2.0 (see `LICENSE` in this directory, copied from the repository root) |

## Copied files

| Vendored path | Upstream path | sha256 |
| --- | --- | --- |
| `app/predictor.py` | `backend/cidi-model/app/predictor.py` | `40f7554614c368fb8dba5b1dbafcfb0c9cf221aea96c930614f45c05396ecd6f` |
| `app/models.py` | `backend/cidi-model/app/models.py` | `a4eb348e6ac5c28f0a83f2b34e65a6fa86502897bbe8fad0b409dcfc862804db` |
| `app/__init__.py` | `backend/cidi-model/app/__init__.py` | 30 bytes, unmodified |
| `LICENSE` | `LICENSE` | `1eb85fc97224598dad1852b5d6483bbc0f0aa8608790dcc657a5a2a761ae9c8c6` |

`predictor.py` needs no edit to run from here: it only imports `app.models`
plus the third-party runtime packages listed in `../requirements.txt`
(numpy, pandas, scikit-learn, torch, pydantic).

## What the demo uses

`../algorithm_bridge.py` puts `vendor/cidi_model` on `sys.path` and imports
`run_diversion_strategy` + the default `DiversionPolicy` from
`app.predictor`. The strategy itself is never re-implemented in `face/`.

## Verifying the copy is unchanged

```powershell
Get-FileHash vendor\cidi_model\app\predictor.py -Algorithm SHA256
# expected 40F7554614C368FB8DBA5B1DBAFCFB0C9CF221AEA96C930614F45C05396ECD6F

# against a local checkout of the upstream repository
Get-FileHash <thisway>\backend\cidi-model\app\predictor.py -Algorithm SHA256
```

## Updating the vendored copy

1. Check out the desired upstream commit.
2. Re-copy the four files above (keep them unmodified).
3. Update the commit, date and sha256 values in this table and in
   `../config/demo.json` → `upstream.commit`.
4. Re-run `python -m unittest discover -s tests` and
   `python tools/verify_demo.py`; the Lake Garden / Hill Lookout regression
   values (9.36 / 0.57) must still match.
