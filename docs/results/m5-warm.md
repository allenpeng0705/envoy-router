# Routing after the local reference screen

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 24 | 24 | 1140.5 | 1162 | 1722 | 27882 | 0 |
| cloud | 20 | 20 | 1015.5 | 1350 | 2577 | 32393 | 24 |
| auto | 24 | 24 | 1047 | 1050 | 1463 | 25189 | 0 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Local | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 723 | ✓ 939 | local | ✓ 591 | fast or tied |
| triage-2 | ✓ 961 | ✓ 855 | local | ✓ 736 | slower pass |
| triage-3 | ✓ 853 | ✓ 909 | local | ✓ 846 | fast or tied |
| transform-1 | ✓ 1373 | ✓ 958 | local | ✓ 1376 | slower pass |
| transform-2 | ✓ 1505 | ✓ 1379 | local | ✓ 1196 | fast or tied |
| transform-3 | ✓ 1143 | ✓ 1956 | local | ✓ 1145 | fast or tied |
| tool-1 | ✓ 1541 | ✓ 770 | local | ✓ 1548 | slower pass |
| tool-2 | ✓ 1722 | ✓ 1134 | local | ✓ 1463 | slower pass |
| tool-3 | ✓ 1411 | ✓ 1363 | local | ✓ 1417 | fast or tied |
| retrieval-1 | ✓ 615 | ✓ 948 | local | ✓ 603 | fast or tied |
| retrieval-2 | ✓ 956 | ✓ 814 | local | ✓ 643 | slower pass |
| retrieval-3 | ✓ 595 | ✓ 998 | local | ✓ 593 | fast or tied |
| continuity-1 | ✓ 964 | ✓ 1033 | local | ✓ 966 | fast or tied |
| continuity-2 | ✓ 792 | ✓ 833 | local | ✓ 563 | fast or tied |
| continuity-3 | ✓ 975 | ✓ 1220 | local | ✓ 975 | fast or tied |
| code_review-1 | ✓ 1138 | ✓ 2464 | local | ✓ 1019 | fast or tied |
| code_review-2 | ✓ 1418 | ✗ 719 | local | ✓ 1075 | chose sole pass |
| code_review-3 | ✓ 1385 | ✗ 2840 | local | ✓ 1374 | chose sole pass |
| math-1 | ✓ 633 | ✓ 2136 | local | ✓ 630 | fast or tied |
| math-2 | ✓ 1618 | ✗ 1287 | local | ✓ 1372 | chose sole pass |
| math-3 | ✓ 1242 | ✓ 2577 | local | ✓ 1244 | fast or tied |
| redaction-1 | ✓ 932 | ✓ 845 | local | ✓ 934 | fast or tied |
| redaction-2 | ✓ 1790 | ✓ 2508 | local | ✓ 1461 | fast or tied |
| redaction-3 | ✓ 1597 | ✗ 908 | local | ✓ 1419 | chose sole pass |

Median absolute timing error was 193 ms. 2 requests took more than twice their estimate.
0 of 24 routed estimates exceeded 10 times the actual request duration.

- 15 fast or tied
- 5 slower pass
- 4 chose sole pass
