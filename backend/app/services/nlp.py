"""Rule-based natural-language food query parser (works offline; Gemini can refine it).

    "I have ₹300 and want spicy vegetarian food for two"
      -> budget_max=300, people=2, diet=veg, spice_min=3
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field, asdict

WORD_NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "couple": 2, "pair": 2}

CUISINES = {
    "north indian": "North Indian", "punjabi": "Punjabi", "mughlai": "Mughlai", "south indian": "South Indian", "chinese": "Chinese",
    "indo chinese": "Chinese", "italian": "Italian", "hyderabadi": "Hyderabadi", "bengali": "Bengali", "tibetan": "Tibetan",
    "gujarati": "Gujarati", "rajasthani": "Rajasthani", "continental": "Continental", "cafe": "Cafe", "american": "American",
    "street food": "Street Food", "chaat": "Street Food", "kebab": "Kebabs", "kebabs": "Kebabs", "thali": "Thali", "healthy": "Healthy",
    "asian": "Chinese", "mexican": "Mexican", "fast food": "Fast Food",
}
DISH_ALIASES = {"momo": "momos", "dosa": "dosa", "biriyani": "biryani", "sandwhich": "sandwich"}

STOP = set(
    """i a an the and or of to in on at for with me my we us you your want wants wanna need needs get give show find looking look something some
    any anything food meal meals eat eating have has having like love craving craving cravings please can could would should is are am be be
    under below less than within upto up max maximum around about budget rs rupees rupee inr people person persons guys friends friend
    good best nice great top tasty delicious near nearby close near-me me. today tonight now quick fast delivery deliver order want-to
    dinner lunch breakfast snack snacks dessert after before really very extra also just only tak ke andar mein me se ka ki ko hai chahiye
    kuch and-a party family group couple pair two three four five six seven eight nine ten one""".split()
)

ALLERGENS = {
    "peanut": ["peanut", "peanuts", "groundnut"], "nuts": ["nut", "nuts", "cashew", "almond", "tree nut"], "dairy": ["dairy", "milk", "lactose"],
    "gluten": ["gluten", "wheat"], "egg": ["egg", "eggs"], "soy": ["soy", "soya"], "shellfish": ["shellfish", "prawn", "shrimp"], "sesame": ["sesame", "til"],
}


@dataclass
class ParsedQuery:
    raw: str = ""
    terms: list[str] = field(default_factory=list)
    budget_max: int | None = None
    budget_min: int | None = None
    people: int | None = None
    diet: str | None = None  # veg | non_veg | vegan | egg
    jain: bool = False
    spice_min: int | None = None
    spice_max: int | None = None
    cravings: list[str] = field(default_factory=list)  # tags: spicy sweet crispy healthy comfort high_protein breakfast late_night
    meal_type: str | None = None  # breakfast | lunch | snack | dinner | dessert
    cuisines: list[str] = field(default_factory=list)
    max_eta: int | None = None
    max_distance: float | None = None
    min_rating: float | None = None
    sort: str | None = None
    offers_only: bool = False
    allergens: list[str] = field(default_factory=list)
    medical: bool = False
    intent: str = "food"  # food | greeting | help | order_status | other

    def to_dict(self) -> dict:
        return asdict(self)

    def chips(self) -> list[dict]:
        c: list[dict] = []
        if self.budget_max:
            c.append({"key": "budget", "label": f"Under ₹{self.budget_max}"})
        if self.people:
            c.append({"key": "people", "label": f"For {self.people}"})
        if self.diet:
            c.append({"key": "diet", "label": {"veg": "Vegetarian", "non_veg": "Non-veg", "vegan": "Vegan", "egg": "Eggetarian"}[self.diet]})
        if self.jain:
            c.append({"key": "jain", "label": "Jain-friendly"})
        if self.spice_min is not None and self.spice_min >= 3:
            c.append({"key": "spice", "label": "Spicy"})
        elif self.spice_max is not None:
            c.append({"key": "spice", "label": "Mild"})
        for cr in self.cravings:
            if cr != "spicy":
                c.append({"key": f"craving:{cr}", "label": cr.replace("_", " ").title()})
        if self.meal_type:
            c.append({"key": "meal", "label": self.meal_type.title()})
        for cu in self.cuisines:
            c.append({"key": f"cuisine:{cu}", "label": cu})
        if self.max_eta:
            c.append({"key": "eta", "label": f"Within {self.max_eta} min"})
        if self.max_distance:
            c.append({"key": "distance", "label": f"Within {self.max_distance:g} km"})
        if self.min_rating:
            c.append({"key": "rating", "label": f"{self.min_rating:g}★ & above"})
        if self.offers_only:
            c.append({"key": "offers", "label": "With offers"})
        for a in self.allergens:
            c.append({"key": f"allergen:{a}", "label": f"Avoiding {a}"})
        for t in self.terms[:4]:
            c.append({"key": f"term:{t}", "label": t.title()})
        return c


_NUM = r"(\d{2,5})"


def _to_int(s: str) -> int:
    return int(s.replace(",", ""))


def parse_query(text: str) -> ParsedQuery:
    raw = (text or "").strip()
    q = raw.lower()
    q = q.replace("₹", " ₹ ").replace("rs.", " rs ").replace("’", "'")
    pq = ParsedQuery(raw=raw)
    if not q:
        return pq

    if re.fullmatch(r"(hi+|hello+|hey+|namaste|hola|yo|good (morning|evening|afternoon))(\s+(there|chaska|bro|friend|buddy|everyone))?[\s!.]*", q):
        pq.intent = "greeting"
        return pq
    if re.search(r"\b(where('?s| is) my (order|food)|track (my )?order|order status|kab aayega|order kahan)\b", q):
        pq.intent = "order_status"
        return pq
    if re.search(r"\b(what can you do|help me|how (do|does) (you|this)|who are you)\b", q):
        pq.intent = "help"
        return pq

    # ---------------- budget
    m = re.search(rf"between\s*₹?\s*{_NUM}\s*(?:and|to|-)\s*₹?\s*{_NUM}", q)
    if m:
        pq.budget_min, pq.budget_max = sorted((_to_int(m.group(1)), _to_int(m.group(2))))
    else:
        patterns = [
            rf"(?:under|below|less than|within|upto|up to|max(?:imum)?|around|about|budget(?: of| is)?|only|at most|not more than)\s*(?:of\s*)?(?:₹|rs|inr)?\s*{_NUM}(?!\s*(?:min|mins|minutes|km|kms|people|persons|ppl))",
            rf"(?:₹|rs|inr)\s*{_NUM}",
            rf"{_NUM}\s*(?:rupees|rupee|rs|inr|₹)",
            rf"{_NUM}\s*(?:tak|ke andar|me|mein)\b",
            rf"(?:i have|i've got|got|spend)\s*(?:₹|rs)?\s*{_NUM}",
        ]
        for pat in patterns:
            m = re.search(pat, q)
            if m:
                pq.budget_max = _to_int(m.group(1))
                break
    if pq.budget_max is not None and pq.budget_max < 30:
        pq.budget_max = None

    # ---------------- people
    people_re = [
        r"(?:for|serves?|feeds?|of)\s*(\d{1,2})(?:\s*(?:people|persons|person|ppl|pax|guests|friends|members))?\b",
        r"(\d{1,2})\s*(?:people|persons|person|ppl|pax|guests|friends|members)\b",
    ]
    for pat in people_re:
        m = re.search(pat, q)
        if m and 1 <= int(m.group(1)) <= 20 and not re.search(rf"(?:₹|rs)\s*{m.group(1)}\b", q):
            pq.people = int(m.group(1))
            break
    if not pq.people:
        m = re.search(r"\b(?:for|family of|party of|group of|serves)\s+(one|two|three|four|five|six|seven|eight|nine|ten|a couple|couple)\b", q)
        if m:
            pq.people = WORD_NUM.get(m.group(1).replace("a ", ""), None)
    if not pq.people and re.search(r"\b(me and my (friend|wife|husband|partner|girlfriend|boyfriend|brother|sister)|for a couple|for two of us|date night)\b", q):
        pq.people = 2
    if not pq.people and re.search(r"\b(for myself|just me|solo|for one|single)\b", q):
        pq.people = 1

    # ---------------- diet
    if re.search(r"\b(non[\s-]?veg(etarian)?|nonveg|meat|chicken|mutton|lamb|fish|prawn|keema|kebab)\b", q):
        if re.search(r"\bnon[\s-]?veg|nonveg\b", q):
            pq.diet = "non_veg"
    elif re.search(r"\bvegan\b", q):
        pq.diet = "vegan"
    elif re.search(r"\b(veg|vegetarian|pure veg|shakahari|veggie)\b", q):
        pq.diet = "veg"
    if re.search(r"\bjain\b", q):
        pq.jain, pq.diet = True, pq.diet or "veg"
    if re.search(r"\b(eggetarian|egg only)\b", q):
        pq.diet = "egg"

    # ---------------- spice
    if re.search(r"\b(not spicy|no spice|non[\s-]?spicy|less spicy|mild|kam teekha|bland)\b", q):
        pq.spice_max = 1
    elif re.search(r"\b(spicy|hot|teekha|fiery|chatpata|masaledar|extra spicy|very spicy|jalapeno|schezwan|chilli|chili)\b", q):
        pq.spice_min = 3
        pq.cravings.append("spicy")
    elif re.search(r"\bmedium spicy|medium spice\b", q):
        pq.spice_min, pq.spice_max = 2, 2

    # ---------------- cravings & meal type
    def add(tag: str):
        if tag not in pq.cravings:
            pq.cravings.append(tag)

    if re.search(r"\b(healthy|light|low[\s-]?cal(orie)?s?|salad|diet|clean eating|fit|nutritious|guilt[\s-]?free)\b", q):
        add("healthy")
    if re.search(r"\b(high[\s-]?protein|protein|gym|muscle|bulking|post[\s-]?workout)\b", q):
        add("high_protein")
    if re.search(r"\b(sweet|dessert|mithai|meetha|sugar|ice ?cream|cake|chocolate)\b", q):
        add("sweet")
        if re.search(r"\b(after (dinner|lunch|meal)|dessert)\b", q):
            pq.meal_type = "dessert"
    if re.search(r"\b(crispy|crunchy|fried|crisp|kurkure)\b", q):
        add("crispy")
    if re.search(r"\b(comfort|cozy|cosy|homely|home[\s-]?style|ghar|khichdi|soul food)\b", q):
        add("comfort")
    if re.search(r"\b(breakfast|brunch|morning|poha|paratha|nashta)\b", q):
        add("breakfast")
        pq.meal_type = pq.meal_type or "breakfast"
    if re.search(r"\b(late[\s-]?night|midnight|after midnight|3 ?am|2 ?am|1 ?am|night owl)\b", q):
        add("late_night")
    if not pq.meal_type:
        for mt, pat in (("lunch", r"\blunch\b"), ("dinner", r"\bdinner\b|\bsupper\b"), ("snack", r"\b(snack|snacks|evening|chai time|tea time|munch)\b")):
            if re.search(pat, q):
                pq.meal_type = mt
                break

    # ---------------- cuisines (longest match first)
    for key in sorted(CUISINES, key=len, reverse=True):
        if re.search(rf"\b{re.escape(key)}\b", q) and CUISINES[key] not in pq.cuisines:
            pq.cuisines.append(CUISINES[key])
            q_wo = q.replace(key, " ")
            q = q_wo
    # ---------------- delivery / distance / rating
    m = re.search(r"(?:in|within|under|<)\s*(\d{2})\s*(?:min|mins|minutes)", q)
    if m:
        pq.max_eta = int(m.group(1))
    elif re.search(r"\b(fast delivery|quick delivery|fastest|super fast|asap|hurry|in a hurry|urgent|quickly)\b", q):
        pq.max_eta = 30
        pq.sort = "eta"
    m = re.search(r"within\s*(\d+(?:\.\d+)?)\s*km", q)
    if m:
        pq.max_distance = float(m.group(1))
    elif re.search(r"\b(near me|nearby|close by|closest|around me|nearest)\b", q):
        pq.max_distance = 4.0
    if re.search(r"\b(best|top[\s-]?rated|highly rated|famous|popular)\b", q):
        pq.min_rating = 4.2
        pq.sort = pq.sort or "rating"
    if re.search(r"\b(offer|offers|discount|deal|deals|coupon|cheap|cheapest|sasta|value for money)\b", q):
        pq.offers_only = "cheap" not in q and "cheapest" not in q and "sasta" not in q
        if re.search(r"\b(cheap|cheapest|sasta)\b", q):
            pq.sort = "price_low"

    # ---------------- allergies / medical
    for canon, words in ALLERGENS.items():
        for w in words:
            if re.search(rf"\b(allergic to|allergy to|allergic|no|without|{w}[\s-]?free|avoid|except)\s+{w}\b", q) or re.search(rf"\b{w}[\s-]?free\b", q) or re.search(rf"allerg\w*\s+(?:to\s+)?{w}\b", q):
                if canon not in pq.allergens:
                    pq.allergens.append(canon)
    if re.search(r"\b(allerg\w*|intolerant|intolerance|celiac|coeliac|diabet\w*|blood pressure|cholesterol|pregnan\w*|cure|treat|medical|doctor|disease|sugar patient)\b", q):
        pq.medical = True

    # ---------------- remaining keywords
    tokens = re.findall(r"[a-z][a-z'\-]{1,}", q)
    used_words = set()
    for phrase in list(CUISINES) + [w for ws in ALLERGENS.values() for w in ws]:
        used_words.update(phrase.split())
    terms: list[str] = []
    for t in tokens:
        t = DISH_ALIASES.get(t, t)
        if t in STOP or t in {"veg", "vegetarian", "non-veg", "nonveg", "vegan", "jain", "spicy", "hot", "mild", "healthy", "sweet", "crispy", "comfort", "protein", "high", "light", "late", "night", "midnight", "allergic", "allergy", "free", "without", "avoid", "except", "not", "no", "min", "mins", "minutes", "km", "kms", "in", "cheap", "cheapest", "sasta", "offers", "offer", "discount", "deal", "deals", "coupon", "teekha", "kam", "mithai", "meetha", "dessert", "fried", "crunchy", "homely", "brunch", "morning", "nashta", "gym", "fit", "diet", "salad", "nutritious", "chatpata", "masaledar", "fiery", "alergic", "friendly", "safe", "diabetic", "diabetes", "sugar", "patient", "pressure", "blood", "cholesterol", "pregnant", "pregnancy", "medical", "doctor", "disease", "intolerant", "intolerance", "celiac", "coeliac", "cure", "treat"}:
            continue
        if t in used_words and t not in {"street", "food"}:
            continue
        if len(t) < 3 or t in terms:
            continue
        terms.append(t)
    pq.terms = terms[:6]
    return pq


def merge_filters(pq: ParsedQuery, f: dict) -> ParsedQuery:
    """Explicit UI filters override what was inferred from text."""
    if f.get("diet"):
        d = f["diet"]
        if d == "jain":
            pq.jain, pq.diet = True, pq.diet or "veg"
        else:
            pq.diet = d
    if f.get("spicy"):
        pq.spice_min = 3
    if f.get("healthy") and "healthy" not in pq.cravings:
        pq.cravings.append("healthy")
    if f.get("max_price"):
        pq.budget_max = int(f["max_price"])
    if f.get("min_price"):
        pq.budget_min = int(f["min_price"])
    if f.get("min_rating"):
        pq.min_rating = float(f["min_rating"])
    if f.get("max_eta"):
        pq.max_eta = int(f["max_eta"])
    if f.get("max_distance"):
        pq.max_distance = float(f["max_distance"])
    if f.get("cuisine"):
        for c in f["cuisine"] if isinstance(f["cuisine"], list) else [f["cuisine"]]:
            if c not in pq.cuisines:
                pq.cuisines.append(c)
    if f.get("offers"):
        pq.offers_only = True
    if f.get("sort"):
        pq.sort = f["sort"]
    return pq
