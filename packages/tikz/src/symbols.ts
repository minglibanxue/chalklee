export type AtomClass = "ord" | "op" | "bin" | "rel" | "open" | "close" | "punct" | "inner" | "space";

const groups: [AtomClass, string][] = [
  ["op", "sum ∑ prod ∏ coprod ∐ int ∫ iint ∬ iiint ∭ oint ∮ bigcap ⋂ bigcup ⋃"],
  ["ord", `alpha α beta β gamma γ delta δ epsilon ϵ varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π varpi ϖ rho ρ varrho ϱ
    sigma σ varsigma ς tau τ upsilon υ phi ϕ varphi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Upsilon Υ Phi Φ Psi Ψ Omega Ω
    angle ∠ triangle △ infty ∞ prime ′ degree ° partial ∂ nabla ∇ emptyset ∅ varnothing ∅ complement ∁ square □ blacksquare ■ blacktriangle ▲ triangledown ▽ lozenge ◊
    bigstar ★ ell ℓ hbar ℏ dagger † ddagger ‡ checkmark ✓ therefore ∴ because ∵ vdots ⋮`],
  ["bin", `times × div ÷ pm ± mp ∓ cdot ⋅ ast ∗ star ⋆ circ ∘ bullet ∙ cap ∩ cup ∪ wedge ∧ land ∧ vee ∨ lor ∨ oplus ⊕ ominus ⊖ otimes ⊗ odot ⊙ bigcirc ◯ bigtriangleup △ bigtriangledown ▽ setminus ∖`],
  ["rel", `le ≤ leq ≤ leqslant ⩽ ge ≥ geq ≥ geqslant ⩾ equiv ≡ approx ≈ sim ∼ simeq ≃ cong ≅ backsim ∽ perp ⊥ parallel ∥ nparallel ∦ mid ∣ propto ∝ in ∈ ni ∋ subset ⊂ supset ⊃
    subseteq ⊆ supseteq ⊇ ll ≪ gg ≫ to → rightarrow → leftarrow ← gets ← leftrightarrow ↔ uparrow ↑ downarrow ↓ Rightarrow ⇒ implies ⟹ Leftarrow ⇐ Leftrightarrow ⇔ iff ⇔
    rightleftharpoons ⇌ longrightarrow ⟶ Longrightarrow ⟹ longleftarrow ⟵ triangleq ≜`],
  ["open", "langle ⟨ lbrace { lbrack [ lparen ("],
  ["close", "rangle ⟩ rbrace } rbrack ] rparen )"],
  ["inner", "cdots ⋯ ldots … dots … dotsc … dotsb ⋯ ddots ⋱"]
];

/** Math commands that stand for one character. */
export const SYMBOLS = new Map<string, { char: string; cls: AtomClass }>();
/** How a character typed directly into a formula behaves. */
export const CHAR_CLASS = new Map<string, AtomClass>([
  ...["+", "−", "∗"].map(c => [c, "bin"] as const), ...["=", "<", ">", ":"].map(c => [c, "rel"] as const),
  ...["(", "["].map(c => [c, "open"] as const), ...[")", "]", "!", "?"].map(c => [c, "close"] as const), [",", "punct"], [";", "punct"], ["∣", "ord"]
]);
for (const [cls, list] of groups) {
  const words = list.split(/\s+/);
  for (let i = 0; i < words.length; i += 2) {
    SYMBOLS.set(words[i], { char: words[i + 1], cls });
    if (!CHAR_CLASS.has(words[i + 1])) CHAR_CLASS.set(words[i + 1], cls);
  }
}

/** Functions written upright. */
export const FUNCTION_NAMES = new Set("sin cos tan cot sec csc arcsin arccos arctan log ln lg exp max min lim gcd".split(" "));
