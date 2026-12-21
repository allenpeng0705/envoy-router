# Routing from a fresh history

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 24 | 24 | 1112.5 | 1082 | 1544 | 25979 | 0 |
| cloud | 19 | 19 | 1202.5 | 1519 | 2904 | 36453 | 24 |
| auto | 22 | 22 | 1063 | 1194 | 2450 | 28661 | 3 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Local | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 775 | ✓ 1479 | local | ✓ 590 | fast or tied |
| triage-2 | ✓ 965 | ✓ 800 | local | ✓ 870 | slower pass |
| triage-3 | ✓ 859 | ✓ 1856 | local | ✓ 850 | fast or tied |
| transform-1 | ✓ 1383 | ✓ 1298 | local | ✓ 1379 | fast or tied |
| transform-2 | ✓ 1197 | ✓ 1142 | local | ✓ 1368 | fast or tied |
| transform-3 | ✓ 1152 | ✓ 995 | local | ✓ 1148 | slower pass |
| tool-1 | ✓ 1544 | ✗ 1664 | local | ✓ 1543 | chose sole pass |
| tool-2 | ✓ 1464 | ✓ 1187 | local | ✓ 1464 | slower pass |
| tool-3 | ✓ 1413 | ✓ 1848 | local | ✓ 1412 | fast or tied |
| retrieval-1 | ✓ 614 | ✓ 862 | local | ✓ 608 | fast or tied |
| retrieval-2 | ✓ 647 | ✓ 1050 | local | ✓ 776 | fast or tied |
| retrieval-3 | ✓ 595 | ✓ 959 | local | ✓ 595 | fast or tied |
| continuity-1 | ✓ 959 | ✓ 3047 | local | ✓ 961 | fast or tied |
| continuity-2 | ✓ 562 | ✓ 872 | local | ✓ 569 | fast or tied |
| continuity-3 | ✓ 977 | ✓ 1445 | local | ✓ 978 | fast or tied |
| code_review-1 | ✓ 1175 | ✓ 2594 | cloud | ✗ 2450 | slower pass * |
| code_review-2 | ✓ 1073 | ✗ 816 | cloud | ✗ 885 | missed sole pass |
| code_review-3 | ✓ 1377 | ✓ 2749 | cloud | ✓ 2748 | slower pass |
| math-1 | ✓ 635 | ✗ 1218 | local | ✓ 638 | chose sole pass |
| math-2 | ✓ 1376 | ✗ 1166 | local | ✓ 1377 | chose sole pass |
| math-3 | ✓ 1242 | ✓ 2609 | local | ✓ 1461 | fast or tied |
| redaction-1 | ✓ 933 | ✓ 724 | local | ✓ 935 | slower pass |
| redaction-2 | ✓ 1458 | ✓ 2904 | local | ✓ 1455 | fast or tied |
| redaction-3 | ✓ 1604 | ✗ 1169 | local | ✓ 1601 | chose sole pass |

22 of 22 routed estimates exceeded 10 times the actual request duration.
Replaying the cold planner with both timing estimates unset changed 20 first choices. This measures sensitivity to timing, without further inference.

- 13 fast or tied
- 6 slower pass
- 4 chose sole pass
- 1 missed sole pass
