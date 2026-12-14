"""Expert-guided retrieval: domain routing rules injected into the tree-search prompt.
No training needed. Edit freely or pass your own rules per document."""

EXPERT_RULES = {
    "research_paper": """
- Method / architecture / how it works -> Method, Model, Approach sections
- Results, accuracy, benchmarks, numbers -> Experiments, Results, tables sections
- Why / motivation / problem -> Abstract, Introduction
- Limitations, future work -> Discussion, Limitations, Conclusion
- Comparison with other work -> Related Work, Results
- Datasets, hyperparameters, setup -> Experiments, Appendix
- Citations / references -> References
""",
    "academic_notes": """
- Definition questions -> the section that introduces the term first
- 'Difference between X and Y' / relationships -> select the section for X AND for Y
- Exam-style / 'explain' questions -> the main topic section plus any examples subsection
- Formulae / derivations -> sections titled Proof, Derivation, Theorem, Formula
""",
    "report": """
- Profitability, EBITDA, margins, revenue drivers -> MD&A / financial review
- Cash flow, liquidity -> Cash flow statement + liquidity notes
- Risks -> Risk factors section
- Debt, leverage -> Balance sheet + debt footnotes
- Strategy, outlook -> CEO letter, Outlook, Strategy
- Numbers in tables -> the statement/table section, not the narrative summary
- Regulatory / legal -> Legal proceedings, compliance
""",
    "manual": """
- How to do X -> Procedures / Operation / Getting started
- Errors, faults -> Troubleshooting
- Specifications, limits -> Specifications / Technical data
- Safety -> Safety / Warnings
""",
    "other": "",
}


def rules_for(doc_type: str) -> str:
    return EXPERT_RULES.get(doc_type, "").strip()
