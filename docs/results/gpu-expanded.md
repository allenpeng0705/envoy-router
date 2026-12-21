# Routing after the local reference screen

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 24 | 24 | 1112.5 | 1082 | 1544 | 25979 | 0 |
| cloud | 19 | 19 | 1202.5 | 1519 | 2904 | 36453 | 24 |
| auto | 23 | 22 | 1115.5 | 2241 | 2621 | 53772 | 18 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Local | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 775 | ✓ 1479 | cloud | ✓ 1008 | slower pass |
| triage-2 | ✓ 965 | ✓ 800 | cloud | ✓ 1107 | fast or tied |
| triage-3 | ✓ 859 | ✓ 1856 | cloud | ✓ 25566 | slower pass |
| transform-1 | ✓ 1383 | ✓ 1298 | cloud | ✓ 1802 | fast or tied |
| transform-2 | ✓ 1197 | ✓ 1142 | cloud | ✓ 949 | fast or tied |
| transform-3 | ✓ 1152 | ✓ 995 | cloud | ✓ 1102 | fast or tied |
| tool-1 | ✓ 1544 | ✗ 1664 | cloud | ✓ 801 | missed sole pass * |
| tool-2 | ✓ 1464 | ✓ 1187 | cloud | ✓ 2258 | fast or tied |
| tool-3 | ✓ 1413 | ✓ 1848 | cloud | ✓ 1068 | slower pass |
| retrieval-1 | ✓ 614 | ✓ 862 | cloud | ✓ 752 | slower pass |
| retrieval-2 | ✓ 647 | ✓ 1050 | cloud | ✓ 1377 | slower pass |
| retrieval-3 | ✓ 595 | ✓ 959 | cloud | ✓ 1551 | slower pass |
| continuity-1 | ✓ 959 | ✓ 3047 | cloud | ✓ 994 | slower pass |
| continuity-2 | ✓ 562 | ✓ 872 | cloud | ✓ 750 | slower pass |
| continuity-3 | ✓ 977 | ✓ 1445 | cloud | ✓ 1191 | slower pass |
| code_review-1 | ✓ 1175 | ✓ 2594 | local | ✓ 1158 | fast or tied |
| code_review-2 | ✓ 1073 | ✗ 816 | local | ✓ 1093 | chose sole pass |
| code_review-3 | ✓ 1377 | ✓ 2749 | local | ✓ 1382 | fast or tied |
| math-1 | ✓ 635 | ✗ 1218 | local | ✓ 638 | chose sole pass |
| math-2 | ✓ 1376 | ✗ 1166 | local | ✓ 1383 | chose sole pass |
| math-3 | ✓ 1242 | ✓ 2609 | local | ✓ 1245 | fast or tied |
| redaction-1 | ✓ 933 | ✓ 724 | cloud | ✓ 852 | fast or tied |
| redaction-2 | ✓ 1458 | ✓ 2904 | cloud | ✓ 2621 | slower pass |
| redaction-3 | ✓ 1604 | ✗ 1169 | cloud | ✗ 1124 | missed sole pass |

0 of 23 routed estimates exceeded 10 times the actual request duration.

- 10 slower pass
- 9 fast or tied
- 2 missed sole pass
- 3 chose sole pass
