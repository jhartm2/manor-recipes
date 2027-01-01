// Grocery-list helpers, shared by the grocery page and the tests (node: require()).
// parseLine("1 1/2 cups sugar, divided") -> { qty: 1.5, unit: "cup", name: "sugar", key: "sugar" }
// combine(items) merges lines for the same ingredient and sums amounts whose units convert.
// aisle(key) guesses the store section from the ingredient name.
(function (root) {
  "use strict";

  var FRAC = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875, "⅕": 0.2, "⅙": 1 / 6 };
  var NUM = "(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?\\s*[½⅓⅔¼¾⅛⅜⅝⅞⅕⅙]|\\d+(?:\\.\\d+)?|[½⅓⅔¼¾⅛⅜⅝⅞⅕⅙])";
  var LEAD = new RegExp("^(" + NUM + ")(?:\\s*(?:-|–|—|to|or)\\s*(" + NUM + "))?\\s*");

  // unit word -> [canonical, kind, size in base units]; volume base = tsp, weight base = oz
  var UNITS = {};
  function u(names, canon, kind, size) { names.split(" ").forEach(function (n) { UNITS[n] = [canon, kind, size]; }); }
  u("teaspoon teaspoons tsp tsps tsp. t t.", "tsp", "vol", 1);
  u("tablespoon tablespoons tbsp tbsps tbsp. tbs tbs. tbl T T.", "tbsp", "vol", 3);
  u("cup cups c c.", "cup", "vol", 48);
  u("pint pints pt pt.", "pint", "vol", 96);
  u("quart quarts qt qt.", "quart", "vol", 192);
  u("gallon gallons gal", "gallon", "vol", 768);
  u("ml milliliter milliliters", "ml", "vol", 0.202884);
  u("l liter liters litre litres", "liter", "vol", 202.884);
  u("ounce ounces oz oz.", "oz", "wt", 1);
  u("pound pounds lb lbs lb. lbs.", "lb", "wt", 16);
  u("g gram grams", "g", "wt", 0.035274);
  u("kg kilogram kilograms", "kg", "wt", 35.274);
  ["clove", "can", "package", "pkg", "stick", "slice", "bunch", "head", "sprig", "pinch", "dash", "jar", "bottle", "box",
    "envelope", "container", "carton", "bag", "loaf", "stalk", "rib", "packet", "sleeve", "square", "drop", "handful", "piece"]
    .forEach(function (w) {
      var canon = w === "pkg" ? "package" : w;
      UNITS[w] = [canon, "count", 1]; UNITS[w + "s"] = [canon, "count", 1];
      if (/(sh|ch|x)$/.test(w)) UNITS[w + "es"] = [canon, "count", 1];
      if (w === "loaf") UNITS.loaves = [canon, "count", 1];
    });
  UNITS.pkg = UNITS["pkg."] = UNITS.pkgs = ["package", "count", 1];

  var PREP = /\b(very|boneless|skinless|bone-in|finely|coarsely|roughly|thinly|freshly|fresh|chopped|minced|diced|sliced|shredded|grated|crushed|peeled|seeded|de-seeded|cored|trimmed|halved|quartered|cubed|melted|softened|beaten|divided|packed|sifted|optional|large|medium|small|extra|heaping|level|room temperature|cold|warm|hot|to taste|for serving|for garnish|plus more)\b/g;

  function num(s) {
    s = s.trim();
    var m;
    if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
    if ((m = s.match(/^(\d+)\/(\d+)$/))) return m[2] > 0 ? m[1] / m[2] : null;
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*([½⅓⅔¼¾⅛⅜⅝⅞⅕⅙])$/))) return +m[1] + FRAC[m[2]];
    if (FRAC[s] !== undefined) return FRAC[s];
    return parseFloat(s);
  }

  function singular(w) {
    if (/(ss|us|is)$/.test(w)) return w;
    if (/ies$/.test(w)) return w.slice(0, -3) + "y";
    if (/(oes|ches|shes|xes)$/.test(w)) return w.slice(0, -2);
    if (/s$/.test(w)) return w.slice(0, -1);
    return w;
  }

  function keyOf(name) {
    var parts = name.toLowerCase().replace(/[*_]/g, "").replace(/\([^)]*\)?/g, " ").split(/[,;]| or /), k = "";
    for (var i = 0; i < parts.length && !k; i++)   // "boneless, skinless chicken": first part with a real name in it
      k = parts[i].replace(/\b(of|a|an|the|about)\b/g, " ").replace(PREP, " ")
        .replace(/[^\p{L}\p{N}&' -]+/gu, " ").replace(/\s+/g, " ").trim();
    var words = k.split(" ");
    if (words.length) words[words.length - 1] = singular(words[words.length - 1]);
    return words.join(" ").trim();
  }

  function parseLine(text) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    var rest = t.replace(/^(about|approx\.?|approximately)\s+/i, "");
    var qty = null, unit = null, kind = null, size = 1, pack = "";
    var m = rest.match(LEAD);
    if (m && /\d|[½⅓⅔¼¾⅛⅜⅝⅞⅕⅙]/.test(m[1]) && !/^-\s*[A-Za-z]/.test(rest.slice(m[1].length))) {   // not "7-Up"
      qty = num(m[2] || m[1]);        // a range buys the larger amount
      rest = rest.slice(m[0].length).replace(/^(large|medium|small|big)\s+(?=[a-z]+\b)/i, function (sz, _w, off, str) {
        var nxt = str.slice(sz.length).match(/^([A-Za-z]+\.?)/);   // "2 large cans juice": the size word goes before the unit
        return nxt && UNITS[nxt[1].toLowerCase()] ? "" : sz;
      });
      var p = rest.match(/^\(([^)]*)\)\s*/);  // "1 (15 oz) can beans": the package size goes with the unit
      if (p) { pack = p[1].trim(); rest = rest.slice(p[0].length); }
      var w = rest.match(/^([A-Za-z]+\.?)\s*/);
      if (w) {
        var hit = UNITS[w[1]] || UNITS[w[1].toLowerCase()];
        if (w[1] === "T" || w[1] === "T.") hit = UNITS.T;     // capital T is a tablespoon,
        else if (w[1] === "t" || w[1] === "t.") hit = UNITS.t; // small t a teaspoon
        if (hit) { unit = hit[0]; kind = hit[1]; size = hit[2]; rest = rest.slice(w[0].length); }
      }
      // a package size only matters with a package word: "1 (15 oz) can", not "7 (31g) ancho chiles"
      if (pack && unit && kind === "count") unit = unit + " (" + pack + ")";
      rest = rest.replace(/^of\s+/i, "");
    }
    if (qty === null) rest = rest.replace(/^(a\s+)?(dash|pinch|sprinkle|splash)(es)?\s+(of\s+)?/i, "");
    var name = rest.replace(/\s+/g, " ").trim() || t;
    if (qty !== null && !unit) {   // "3 garlic cloves" -> 3 cloves of garlic
      var tail = name.match(/^([\w\s-]+?)\s+(cloves?|stalks?|ribs?|sprigs?|heads?|bunch(?:es)?|slices?)\b(.*)$/i);
      if (tail && UNITS[tail[2].toLowerCase()]) { unit = UNITS[tail[2].toLowerCase()][0]; kind = "count"; name = (tail[1] + tail[3]).trim(); }
    }
    if (unit === "stick" && /butter|margarine|oleo/i.test(name)) { kind = "vol"; size = 24; }   // a stick of butter is ½ cup
    return { text: t, qty: qty, unit: unit ? unit.trim() : null, kind: kind, size: size, name: name, key: keyOf(name) || t.toLowerCase() };
  }

  // ---- amounts ----
  function frac(n) {
    var whole = Math.floor(n + 1e-9), f = n - whole, best = "", err = 1;
    [[0, ""], [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [3 / 8, "⅜"], [1 / 2, "½"], [5 / 8, "⅝"], [2 / 3, "⅔"], [3 / 4, "¾"], [7 / 8, "⅞"], [1, ""]]
      .forEach(function (c) { var e = Math.abs(f - c[0]); if (e < err) { err = e; best = c; } });
    if (best[0] === 1) { whole += 1; best = [0, ""]; }
    if (n >= 20) return String(Math.round(n));
    return (whole ? String(whole) : (best[1] ? "" : "0")) + best[1];
  }

  function plural(unit, n) {
    if (!unit) return "";
    if (/^(tsp|tbsp|oz|lb|g|kg|ml)$/.test(unit) || n <= 1) return unit === "lb" && n > 1 ? "lb" : unit;
    if (/ \(/.test(unit)) return unit.replace(/^(\w+)/, function (w) { return pluralWord(w); });
    return pluralWord(unit);
  }
  function pluralWord(w) { return /(sh|ch|x)$/.test(w) ? w + "es" : w === "loaf" ? "loaves" : w + "s"; }

  // Volume totals in tsp -> the friendliest unit; weight totals in oz -> lb when large.
  function showVol(tsp) {
    if (tsp >= 48 * 0.25 - 1e-9) return [tsp / 48, "cup"];
    if (tsp >= 3 - 1e-9) return [tsp / 3, "tbsp"];
    return [tsp, "tsp"];
  }
  function showWt(oz) { return oz >= 16 ? [oz / 16, "lb"] : [oz, "oz"]; }

  function amountText(parts) {
    var out = [], vol = 0, wt = 0, counts = {}, order = [];
    parts.forEach(function (p) {
      if (p.qty === null) return;
      if (p.kind === "vol") vol += p.qty * p.size;
      else if (p.kind === "wt") wt += p.qty * p.size;
      else { var k = p.unit || ""; if (!(k in counts)) { counts[k] = 0; order.push(k); } counts[k] += p.qty; }
    });
    order.forEach(function (k) { out.push((frac(counts[k]) + " " + plural(k, counts[k])).trim()); });
    if (wt) { var w = showWt(wt); out.push(frac(w[0]) + " " + w[1]); }
    if (vol) { var v = showVol(vol); out.push(frac(v[0]) + " " + plural(v[1], v[0])); }
    return out.join(" + ");
  }

  // ---- aisles ----
  var AISLES = [
    ["Frozen", /\bfrozen\b|cool whip|whipped topping|ice cream|puff pastry|\bsherbet\b/],
    ["Spices & Seasonings", /\bsalt\b|black pepper|white pepper|peppercorn|pepper flake|red pepper$|ground pepper|^pepper$|cayenne|paprika|cumin|coriander|oregano|cinnamon|nutmeg|\bclove\b(?! garlic)|allspice|bay lea|chili powder|chile powder|garlic powder|onion powder|garlic salt|seasoning|\bdried\b|ground ginger|curry|turmeric|cardamom|\bdill weed|celery seed|poppy seed|sesame seed|mustard seed|caraway|ancho|guajillo|arbol|chipotle powder|italian herb|herbes|thyme leaves|flake|marjoram|savory|aji |\bmsg\b/],
    ["Pantry", /\bbroth\b|\bstock\b|bouillon|cream of|\bsoup\b|tomato paste|tomato sauce|canned|diced tomato|crushed tomato|stewed tomato|peanut butter|coconut milk|\bbean\b|\brice\b|pasta|noodle|macaroni|spaghetti|\boil\b|vinegar|\bsauce\b|ketchup|catsup|mustard|mayonnaise|miracle whip|\bmayo\b|honey|syrup|\bolive\b|pickle|relish|cracker|cereal|chip\b|salsa|worcestershire|jelly|\bjam\b|preserve|raisin|\btea\b|coffee|pretzel|tuna|crouton|stuffing|breadcrumb|bread crumb|panko|jell-o|jello|gelatin|pimento|water chestnut|chow mein|\bnut\b|walnut|pecan|almond|peanut|cashew|pistachio|dried fruit|date\b|maraschino|pie filling|soy\b|tahini|hot sauce|tabasco|liquid smoke|cornflake|corn flake|pimiento|pimento|gravy|chex|french fried onion|dressing|pumpkin|sauerkraut|triscuit|dijon|currant|v-8|evaporated|rice krispie|oats?\b|oatmeal/],
    ["Baking", /flour|sugar|baking soda|baking powder|yeast|vanilla|extract|chocolate|cocoa|cornstarch|corn starch|shortening|crisco|marshmallow|coconut|condensed milk|evaporated milk|cake mix|pudding|brownie mix|sprinkle|molasses|corn syrup|graham|cream (of )?tartar|food coloring|chips?$|butterscotch|karo|pie crust|pie shell|pastry crust|meringue|bisquick|frosting|icing|muffin mix|colada mix/],
    ["Drinks", /\bsoda\b|7-up|7 up|sprite|ginger ale|club soda|sparkling|seltzer|tonic|\bwine\b|\bbeer\b|vodka|rum\b|bourbon|whiskey|brandy|liqueur|kahlua|champagne|juice concentrate|lemonade|punch|orange juice|apple juice|pineapple juice|cranberry juice|grape juice|kool-aid|tang\b|sherry|sauterne|vermouth|marsala/],
    ["Meat & Seafood", /beef|chuck|steak|brisket|pork|\bchop\b|chicken|turkey|lamb|bacon|sausage|\bham\b|oxtail|short rib|\bribs?\b|veal|shrimp|salmon|fish|crab|lobster|scallop|clam|hamburger|meatball|pepperoni|salami|prosciutto|chorizo|hot dog|frank|kielbasa|roast\b|venison|duck|anchov|\bmeat\b/],
    ["Dairy & Eggs", /\bmilk\b|butter|cream|cheese|yogurt|\begg\b|eggs|buttermilk|half-and-half|half and half|margarine|oleo|parmesan|mozzarella|cheddar|ricotta|feta|oaxaca|velveeta|cottage|crescent roll|biscuit dough|refrigerated/],
    ["Bakery", /bread|tortilla|\bbun\b|\broll\b|rolls|pita|bagel|croissant|english muffin|baguette|loaf|taco shell|tostada|toast/],
    ["Produce", /onion|garlic|tomato|potato|lettuce|celery|carrot|pepper|lemon|lime|orange|apple|banana|berry|berries|strawberr|blueberr|raspberr|cranberr|cherr|peach|pear|plum|grape|melon|pineapple|mango|kiwi|cilantro|parsley|basil|mint|rosemary|thyme|sage|dill|chive|scallion|shallot|ginger|mushroom|spinach|kale|cabbage|cucumber|zucchini|squash|avocado|\bcorn\b|broccoli|cauliflower|asparagus|green bean|pea\b|peas|radish|beet|leek|jalape|serrano|poblano|chile|chili|arugula|greens|sprout|pomegranate|rhubarb|sweet potato|yam|turnip|parsnip|eggplant|okra|artichoke|fennel|herb|romaine|vegetable|fruit/],
  ];
  var SKIP = /^(ice|ice cube|ice cubes)$|(^|\s)water$/;   // nobody buys tap water (coconut/tonic water are kept below)
  var KEEP = /coconut water|tonic water|sparkling water|soda water|rose water|mineral water/;

  function aisle(key) {
    for (var i = 0; i < AISLES.length; i++) if (AISLES[i][1].test(key)) return AISLES[i][0];
    return "Other";
  }
  var AISLE_ORDER = ["Produce", "Meat & Seafood", "Dairy & Eggs", "Bakery", "Pantry", "Baking", "Spices & Seasonings", "Frozen", "Drinks", "Other"];

  // items: [{ id, text, checked, recipe_title, ... }] -> [{ aisle, rows: [{ key, label, amount, ids, checked, recipes, lines }] }]
  function combine(items) {
    var byKey = {}, order = [];
    items.forEach(function (it) {
      var p = parseLine(it.text);
      if (SKIP.test(p.key) && !KEEP.test(p.key)) return;
      var k = p.key + "|" + (it.checked ? 1 : 0);   // checked and unchecked copies stay apart
      if (!byKey[k]) { byKey[k] = { key: p.key, name: p.name, parts: [], ids: [], items: [], checked: !!it.checked }; order.push(k); }
      var g = byKey[k];
      g.parts.push(p); g.ids.push(it.id); g.items.push(it);
      if (p.name.length < g.name.length) g.name = p.name;
      if (p.qty > 1 && !p.unit && (!g.many || p.name.length < g.many.length)) g.many = p.name;   // "eggs", not "egg"
    });
    var aisles = {};
    order.forEach(function (k) {
      var g = byKey[k], amount = amountText(g.parts), loose = g.parts.filter(function (p) { return p.qty === null; }).length;
      var recipes = [];
      g.items.forEach(function (it) { var r = it.recipe_title || ""; if (r && recipes.indexOf(r) < 0) recipes.push(r); });
      var counted = g.parts.every(function (p) { return p.qty !== null && !p.unit; });
      var total = g.parts.reduce(function (n, p) { return n + (p.qty || 0); }, 0);
      var row = { key: g.key, label: cleanName(counted && total > 1 && g.many ? g.many : g.name), amount: amount + (amount && loose ? " + more" : ""), ids: g.ids, checked: g.checked,
        recipes: recipes, lines: g.items.map(function (it) { return it.text; }) };
      var a = aisle(g.key);
      (aisles[a] = aisles[a] || []).push(row);
    });
    return AISLE_ORDER.filter(function (a) { return aisles[a]; }).map(function (a) {
      return { aisle: a, rows: aisles[a].sort(function (x, y) { return (x.checked - y.checked) || x.label.localeCompare(y.label); }) };
    });
  }

  function cleanName(n) {
    var s = n.replace(/\(\([^)]*\)\)?\s*\)?/g, "").replace(/\s+\)/g, "").replace(/\s{2,}/g, " ").replace(/[,;]\s*$/, "").trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // Scale the leading amount of one ingredient line ("1 1/2 cups flour" x2 -> "3 cups flour").
  function scaleLine(text, k) {
    if (!k || Math.abs(k - 1) < 1e-9) return text;
    var t = String(text), m = t.match(LEAD);
    if (!m || !/\d|[½⅓⅔¼¾⅛⅜⅝⅞⅕⅙]/.test(m[1]) || /^-\s*[A-Za-z]/.test(t.slice(m[1].length))) return text;
    var a = frac(num(m[1]) * k), rest = t.slice(m[0].length);
    var mid = m[2] ? t.slice(m[1].length, m[0].length).replace(m[2], frac(num(m[2]) * k)) : t.slice(m[1].length, m[0].length);
    return a + mid + rest;
  }

  var api = { scaleLine: scaleLine, parseLine: parseLine, combine: combine, aisle: aisle, amountText: amountText, keyOf: keyOf, AISLE_ORDER: AISLE_ORDER };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GroceryLib = api;
})(this);
