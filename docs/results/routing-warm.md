# Routing after the local reference screen

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 14 | 14 | 224.5 | 577 | 2062 | 13858 | 0 |
| cloud | 18 | 17 | 1326.5 | 2064 | 4547 | 49547 | 24 |
| auto | 16 | 16 | 279 | 794 | 2761 | 19064 | 6 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Qwen | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 103 | ✓ 1144 | local | ✓ 101 | fast or tied |
| triage-2 | ✓ 97 | ✓ 778 | local | ✓ 91 | fast or tied |
| triage-3 | ✗ 118 | ✓ 7215 | local | ✗ 105 | missed sole pass |
| transform-1 | ✗ 794 | ✓ 1351 | local | ✗ 804 | missed sole pass |
| transform-2 | ✗ 482 | ✓ 1139 | local | ✗ 474 | missed sole pass |
| transform-3 | ✓ 237 | ✓ 1038 | local | ✓ 229 | fast or tied |
| tool-1 | ✓ 294 | ✓ 1092 | local | ✓ 276 | fast or tied |
| tool-2 | ✓ 292 | ✓ 3488 | local | ✓ 282 | fast or tied |
| tool-3 | ✓ 288 | ✗ 1379 | local | ✓ 268 | chose sole pass |
| retrieval-1 | ✓ 883 | ✓ 946 | local | ✓ 887 | fast or tied |
| retrieval-2 | ✓ 890 | ✓ 3437 | local | ✓ 876 | fast or tied |
| retrieval-3 | ✓ 890 | ✓ 1226 | local | ✓ 887 | fast or tied |
| continuity-1 | ✓ 167 | ✓ 3223 | local | ✓ 174 | fast or tied |
| continuity-2 | ✓ 181 | ✓ 767 | local | ✓ 190 | fast or tied |
| continuity-3 | ✓ 200 | ✓ 1242 | local | ✓ 200 | fast or tied |
| code_review-1 | ✗ 129 | ✗ 2539 | cloud | ✓ 2747 | neither passed * |
| code_review-2 | ✓ 132 | ✗ 1000 | cloud | ✗ 827 | missed sole pass |
| code_review-3 | ✗ 125 | ✓ 2490 | cloud | ✓ 2610 | chose sole pass |
| math-1 | ✗ 2062 | ✗ 1112 | cloud | ✗ 990 | neither passed |
| math-2 | ✗ 1413 | ✗ 4547 | cloud | ✗ 2761 | neither passed |
| math-3 | ✗ 3528 | ✓ 2609 | cloud | ✓ 2763 | chose sole pass |
| redaction-1 | ✗ 178 | ✓ 1302 | local | ✗ 170 | missed sole pass |
| redaction-2 | ✗ 212 | ✓ 2797 | local | ✗ 188 | missed sole pass |
| redaction-3 | ✓ 163 | ✗ 1686 | local | ✓ 164 | chose sole pass |

23 of 23 routed estimates exceeded 10 times the actual request duration.

- 11 fast or tied
- 6 missed sole pass
- 4 chose sole pass
- 3 neither passed
