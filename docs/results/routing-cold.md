# Routing from a fresh history

Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |
|---|---:|---:|---:|---:|---:|---:|---:|
| local | 14 | 14 | 224.5 | 577 | 2062 | 13858 | 0 |
| cloud | 18 | 17 | 1326.5 | 2064 | 4547 | 49547 | 24 |
| auto | 16 | 15 | 190.5 | 844 | 2848 | 20254 | 4 |

The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.

| Case | Qwen | MiniMax | Route | Routed | Decision |
|---|---:|---:|---|---:|---|
| triage-1 | ✓ 103 | ✓ 1144 | local | ✓ 115 | fast or tied |
| triage-2 | ✓ 97 | ✓ 778 | local | ✓ 119 | fast or tied |
| triage-3 | ✗ 118 | ✓ 7215 | local | ✗ 108 | missed sole pass |
| transform-1 | ✗ 794 | ✓ 1351 | local | ✗ 782 | missed sole pass |
| transform-2 | ✗ 482 | ✓ 1139 | local | ✗ 450 | missed sole pass |
| transform-3 | ✓ 237 | ✓ 1038 | local | ✓ 181 | fast or tied |
| tool-1 | ✓ 294 | ✓ 1092 | local | ✓ 298 | fast or tied |
| tool-2 | ✓ 292 | ✓ 3488 | local | ✓ 285 | fast or tied |
| tool-3 | ✓ 288 | ✗ 1379 | local | ✓ 292 | chose sole pass |
| retrieval-1 | ✓ 883 | ✓ 946 | local | ✓ 91 | fast or tied |
| retrieval-2 | ✓ 890 | ✓ 3437 | local | ✓ 74 | fast or tied |
| retrieval-3 | ✓ 890 | ✓ 1226 | local | ✓ 87 | fast or tied |
| continuity-1 | ✓ 167 | ✓ 3223 | local | ✓ 68 | fast or tied |
| continuity-2 | ✓ 181 | ✓ 767 | local | ✓ 72 | fast or tied |
| continuity-3 | ✓ 200 | ✓ 1242 | local | ✓ 88 | fast or tied |
| code_review-1 | ✗ 129 | ✗ 2539 | cloud | ✓ 2848 | neither passed * |
| code_review-2 | ✓ 132 | ✗ 1000 | cloud | ✗ 1236 | missed sole pass |
| code_review-3 | ✗ 125 | ✓ 2490 | cloud | ✓ 2641 | chose sole pass |
| math-1 | ✗ 2062 | ✗ 1112 | local | ✗ 2029 | neither passed |
| math-2 | ✗ 1413 | ✗ 4547 | local | ✗ 1570 | neither passed |
| math-3 | ✗ 3528 | ✓ 2609 | local → cloud | ✓ 6281 | missed sole pass |
| redaction-1 | ✗ 178 | ✓ 1302 | local | ✗ 184 | missed sole pass |
| redaction-2 | ✗ 212 | ✓ 2797 | local | ✗ 197 | missed sole pass |
| redaction-3 | ✓ 163 | ✗ 1686 | local | ✓ 158 | chose sole pass |

22 of 22 routed estimates exceeded 10 times the actual request duration.
Replaying the cold planner with both timing estimates unset changed 20 first choices. This measures sensitivity to timing, without further inference.

- 11 fast or tied
- 7 missed sole pass
- 3 chose sole pass
- 3 neither passed
