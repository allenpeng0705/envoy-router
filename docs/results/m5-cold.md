# Routing from a fresh history

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 24 | 24 | 1140.5 | 1162 | 1722 | 27882 | 0 |
| cloud | 20 | 20 | 1015.5 | 1350 | 2577 | 32393 | 24 |
| auto | 17 | 17 | 1078 | 1507 | 2646 | 36163 | 24 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Local | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 723 | ✓ 939 | cloud | ✓ 1106 | slower pass |
| triage-2 | ✓ 961 | ✓ 855 | cloud | ✓ 944 | fast or tied |
| triage-3 | ✓ 853 | ✓ 909 | cloud | ✓ 992 | fast or tied |
| transform-1 | ✓ 1373 | ✓ 958 | cloud | ✓ 1205 | fast or tied |
| transform-2 | ✓ 1505 | ✓ 1379 | cloud | ✓ 1109 | fast or tied |
| transform-3 | ✓ 1143 | ✓ 1956 | cloud | ✓ 945 | slower pass |
| tool-1 | ✓ 1541 | ✓ 770 | cloud | ✗ 963 | fast or tied * |
| tool-2 | ✓ 1722 | ✓ 1134 | cloud | ✓ 4577 | fast or tied |
| tool-3 | ✓ 1411 | ✓ 1363 | cloud | ✗ 1273 | fast or tied * |
| retrieval-1 | ✓ 615 | ✓ 948 | cloud | ✓ 940 | slower pass |
| retrieval-2 | ✓ 956 | ✓ 814 | cloud | ✓ 954 | fast or tied |
| retrieval-3 | ✓ 595 | ✓ 998 | cloud | ✓ 2571 | slower pass |
| continuity-1 | ✓ 964 | ✓ 1033 | cloud | ✓ 957 | fast or tied |
| continuity-2 | ✓ 792 | ✓ 833 | cloud | ✓ 1030 | fast or tied |
| continuity-3 | ✓ 975 | ✓ 1220 | cloud | ✓ 1050 | slower pass |
| code_review-1 | ✓ 1138 | ✓ 2464 | cloud | ✗ 2646 | slower pass * |
| code_review-2 | ✓ 1418 | ✗ 719 | cloud | ✗ 732 | missed sole pass |
| code_review-3 | ✓ 1385 | ✗ 2840 | cloud | ✓ 2557 | missed sole pass * |
| math-1 | ✓ 633 | ✓ 2136 | cloud | ✗ 971 | slower pass * |
| math-2 | ✓ 1618 | ✗ 1287 | cloud | ✗ 1124 | missed sole pass |
| math-3 | ✓ 1242 | ✓ 2577 | cloud | ✓ 2591 | slower pass |
| redaction-1 | ✓ 932 | ✓ 845 | cloud | ✓ 729 | fast or tied |
| redaction-2 | ✓ 1790 | ✓ 2508 | cloud | ✓ 2528 | slower pass |
| redaction-3 | ✓ 1597 | ✗ 908 | cloud | ✗ 1669 | missed sole pass |

Median absolute timing error was 557 ms. 4 requests took more than twice their estimate.
0 of 23 routed estimates exceeded 10 times the actual request duration.
Replaying the cold planner with both timing estimates unset changed 1 first choices. This measures sensitivity to timing, without further inference.

- 9 slower pass
- 11 fast or tied
- 4 missed sole pass
