// Description -> category classifier. Faithful JS port of XLSXReader's
// SimpleClassifier (NFBaeza/XLSXReader src/simpleClassifier.cpp), used by the
// tabular (xlsx/xls/csv) parsers so web imports match the desktop app's XLSX
// imports in the shared Supabase project.
//
// Order matters: first matching rule wins; "others" if nothing matches.
// Note: the PDF parsers use a separate, slightly different classifier ported
// in statement_extract.py — that mirrors the desktop, where the PDF and XLSX
// readers also use different category names (e.g. "food delivery" vs
// "delivery/eating out", "healthcare" vs "healtcare").
const RULES = [
  // A refund (devolución) is money coming back to you — income. Keep it FIRST so
  // "Devolución <merchant>" books as 'refund', not the merchant's expense
  // category (the merchant rules below would otherwise win on first-match).
  [/devoluci[oó]n/i, 'refund'],
  [/lider|walmart|unimarc|liquimax|laicao|santa\*isabel|sta\*isabel|homecenter|hiper|(?<!ali)\bexpress\b|jumbo|tottus|(santa|sta)\s*isabel|esencia\s*vegana|ekono|mayorista\s*10/i, 'groceries'],
  [/farmacias?\s*(ahumada|cruz\s*verde|salcobrand|knop|dr\.?\s*simi)|fasa|cruzverde/i, 'drugstore'],
  [/uber\s*eats|mcdonald|burger\s*king|starbucks|papa\s*john|domino|Dunkin|subway|kfc|juan\s*maestro|tarragona|pizza|rappi|pedidos\s*ya|cornershop|ifood|doggis|restauran/i, 'delivery/eating out'],
  [/efe|uber|cabify|didi|beat|Condor|tur\s*bus|bip!?|metro\s*s\.?a|recarga\s*bip/i, 'transport'],
  [/copec|shell|petrobras|enex|gasolinera|combustible|estacion\s*de\s*servicio/i, 'gas'],
  [/enel|chilquinta|cge|aguas\s*andinas|esval|essbio|entel|movistar|Telefónica|claro|wom|vtr|mundo\s*pacifico|gtd|telsur|metrogas|gas\s*natural|lipigas|abastible/i, 'utilities'],
  [/clinica|hospital|isapre|fonasa|colmena|consalud|banmedica|vida\s*tres|megasalud|integramedica|red\s*salud|dental|optica|laboratorio/i, 'healtcare'],
  [/universidad|colegio|instituto|escuela|jardin\s*infantil|duoc|inacap|aiep|matricula|arancel|mensualidad\s*escolar/i, 'education'],
  [/netflix|spotify|disney|hbo|amazon\s*prime|youtube\s*premium|steam|playstation|xbox|nintendo|cineplanet|cinemark|cinepolis|hoyts|apple\.com|google\s*play/i, 'subscription'],
  [/aliexpress|alibaba|\btemu\b|\bshein\b|\bwish\b|banggood|gearbest|dhgate/i, 'online shopping'],
  [/rosen|DECATHLON|hym|pc\s*Factory|falabella|ripley|paris|la\s*polar|hites|abcdin|sodimac|homecenter|easy|construmart|imperial|corona|ikea|amazon|mercadolibre|merpago|mercado\s*pago/i, 'retail'],
  [/flores|\bzara\b|h&m|forever\s*21|\bnike\b|\badidas\b|\bpuma\b|\bbata\b|hush\s*puppies|tricot|fashion/i, 'clothes'],
  [/seguro|mapfre|liberty|bci\s*seguros|chilena\s*consolidada|metlife|zurich|hdi/i, 'insurance'],
  [/abono|dep[oó]sito|reembolso/i, 'deposit'],
  [/transf|transferencia/i, 'bank transfer'],
  [/pago\s*tarjeta|pago\s*tc|pago.*cr[eé]dito/i, 'card payment'],
  [/\bgiro\b|cajero\s*autom[aá]tico|atm|redbanc|retiro/i, 'withdraw cash'],
  [/comisi[oó]n|comisiones|amortizacion|impuesto|inter[eé]ses|cargo\s*mantenci[oó]n|costo\s*mantenci[oó]n/i, 'bank comission'],
  [/sueldo|remuneraci[oó]n|honorario|n[oó]mina|liquidaci[oó]n\s*sueldo|proveedor/i, 'paycheck'],
  [/inversi[oó]n|corredores/i, 'investment'],
  [/pago\s*en\s*linea|pago.*internet|webpay|servipag|sencillito|caja\s*vecina/i, 'online payment'],
  [/compra/i, 'purchase'],
]

export function classify(description) {
  const d = description || ''
  for (const [rx, cat] of RULES) {
    if (rx.test(d)) return cat
  }
  return 'others'
}
