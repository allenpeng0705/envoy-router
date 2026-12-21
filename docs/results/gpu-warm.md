# Routing after the local reference screen

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 24 | 24 | 1112.5 | 1082 | 1544 | 25979 | 0 |
| cloud | 19 | 19 | 1202.5 | 1519 | 2904 | 36453 | 24 |
| auto | 23 | 23 | 1068 | 1170 | 2440 | 28073 | 3 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Local | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 775 | ✓ 1479 | local | ✓ 591 | fast or tied |
| triage-2 | ✓ 965 | ✓ 800 | local | ✓ 738 | slower pass |
| triage-3 | ✓ 859 | ✓ 1856 | local | ✓ 851 | fast or tied |
| transform-1 | ✓ 1383 | ✓ 1298 | local | ✓ 1380 | fast or tied |
| transform-2 | ✓ 1197 | ✓ 1142 | local | ✓ 1207 | fast or tied |
| transform-3 | ✓ 1152 | ✓ 995 | local | ✓ 1152 | slower pass |
| tool-1 | ✓ 1544 | ✗ 1664 | local | ✓ 1549 | chose sole pass |
| tool-2 | ✓ 1464 | ✓ 1187 | local | ✓ 1478 | slower pass |
| tool-3 | ✓ 1413 | ✓ 1848 | local | ✓ 1415 | fast or tied |
| retrieval-1 | ✓ 614 | ✓ 862 | local | ✓ 610 | fast or tied |
| retrieval-2 | ✓ 647 | ✓ 1050 | local | ✓ 647 | fast or tied |
| retrieval-3 | ✓ 595 | ✓ 959 | local | ✓ 598 | fast or tied |
| continuity-1 | ✓ 959 | ✓ 3047 | local | ✓ 959 | fast or tied |
| continuity-2 | ✓ 562 | ✓ 872 | local | ✓ 567 | fast or tied |
| continuity-3 | ✓ 977 | ✓ 1445 | local | ✓ 984 | fast or tied |
| code_review-1 | ✓ 1175 | ✓ 2594 | cloud | ✓ 2756 | slower pass |
| code_review-2 | ✓ 1073 | ✗ 816 | cloud | ✗ 930 | missed sole pass |
| code_review-3 | ✓ 1377 | ✓ 2749 | cloud | ✓ 2440 | slower pass |
| math-1 | ✓ 635 | ✗ 1218 | local | ✓ 768 | chose sole pass |
| math-2 | ✓ 1376 | ✗ 1166 | local | ✓ 1378 | chose sole pass |
| math-3 | ✓ 1242 | ✓ 2609 | local | ✓ 1248 | fast or tied |
| redaction-1 | ✓ 933 | ✓ 724 | local | ✓ 938 | slower pass |
| redaction-2 | ✓ 1458 | ✓ 2904 | local | ✓ 1464 | fast or tied |
| redaction-3 | ✓ 1604 | ✗ 1169 | local | ✓ 1425 | chose sole pass |

23 of 23 routed estimates exceeded 10 times the actual request duration.

- 13 fast or tied
- 6 slower pass
- 4 chose sole pass
- 1 missed sole pass
