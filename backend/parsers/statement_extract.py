#!/usr/bin/env python3
"""PDF bank-statement parser CLI for the web backend.

A faithful Python port of NFBaeza/bank-statement-parser (the Qt desktop lib):
the pdfplumber text-extraction sidecar + the per-bank parsing logic + the
SimpleClassifier. The C++/Qt layer of that repo only existed to call the same
pdfplumber script and regex-parse its output, so we skip it entirely here.

Contract (set as backend/.env PDF_PARSER_CMD):
    python statement_extract.py {bank} {accountType} <file.pdf>
The backend substitutes {bank}/{accountType} and appends the PDF path LAST.

stdout: a JSON array of {date, amount, category, description} on success,
or {"error": "..."} on failure (the backend surfaces .error as the message).
Exit code is always 0 so the backend reads our JSON rather than a generic
"command failed" string.

Currently implemented: BICE debit (the only bank/type implemented upstream).
"""
import datetime
import json
import re
import sys

_CURRENT_YEAR = datetime.date.today().year

try:
    import pdfplumber
except ImportError:
    json.dump({"error": "pdfplumber not installed in the backend Python env. "
                        "Run: backend/.venv/bin/pip install -r "
                        "backend/parsers/requirements-pdf.txt"}, sys.stdout)
    sys.exit(0)


# ----------------------------------------------------------------------------
# Text extraction (port of tools/extract_pdf.py)
# ----------------------------------------------------------------------------
def extract_pages(path):
    pages = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            pages.append(page.extract_text(x_tolerance=2, y_tolerance=2) or "")
    return pages


def extract_word_pages(path):
    # Per-page list of words with x positions, for column-aware parsing of
    # bordered multi-column tables (Banco de Chile cartolas) where plain text
    # extraction loses which money column (cargos/abonos/saldo) a number is in.
    pages = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            pages.append(page.extract_words(x_tolerance=2, y_tolerance=2))
    return pages


# ----------------------------------------------------------------------------
# Shared helpers (port of src/bank.cpp)
# ----------------------------------------------------------------------------
_SPANISH_MONTHS = {
    "ene": 1, "feb": 2, "mar": 3, "abr": 4, "may": 5, "jun": 6,
    "jul": 7, "ago": 8, "sep": 9, "oct": 10, "nov": 11, "dic": 12,
}


def spanish_month(name):
    return _SPANISH_MONTHS.get(name[:3].lower(), 0)


def parse_clp_amount(raw):
    s = re.sub(r"[^0-9,.\-]", "", raw)
    if "," in s:
        s = s.replace(".", "").replace(",", ".")  # dots=thousands, comma=decimal
    else:
        s = s.replace(".", "")                      # integer CLP w/ thousands sep
    try:
        return float(s)
    except ValueError:
        return 0.0


_IC = re.IGNORECASE

# cleanDescription regexes, applied in the same order as the C++ original.
_RUT_RX = re.compile(r"\b(?:Rut\s+)?\d{1,2}\.\d{3}\.\d{3}-[\dkK]\b", _IC)
_TIME_RX = re.compile(r"\ba\s*las\s*\d{1,2}:\d{2}(?::\d{2})?\s*hrs?\.?", _IC)
_DATE_RX = re.compile(r"\bel\s*(?:\d{1,2}/\d{1,2}/\d{2,4}|\d{4}-\d{2}-\d{2})\b", _IC)
_BARE_DATE_RX = re.compile(r"\b(?:\d{1,2}/\d{1,2}/\d{2,4}|\d{4}-\d{2}-\d{2})\b")
_BARE_TIME_RX = re.compile(r"\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*hrs?\.?)?", _IC)
_MONTO_RX = re.compile(r",?\s*monto\s*\$?\s*[\d\.,]*\.?", _IC)
_OPNR_RX = re.compile(r"\b(?:Nro\.?\s*Oper\.?|boleta\s*N\.?)\s*\d+", _IC)
_LONGID_RX = re.compile(r"\b\d{10,}\b")
_BANKNOISE_RX = re.compile(r"\b(?:O\.\s*Gerencia|Agustinas)\b", _IC)
_CONNECTOR_RX = re.compile(r",?\s*\b(?:a\s*las|el|hrs?\.?|via\s+internet)\b", _IC)
_DOUBLE_COMMA_RX = re.compile(r"\s*,\s*,+\s*")
_WS_RX = re.compile(r"\s+")
_TRAIL_RX = re.compile(r"[\s,\.;:]+$")


def simplified(s):
    # Qt QString::simplified(): trim + collapse internal whitespace to one space.
    return " ".join(s.split())


def clean_description(desc):
    desc = simplified(desc)
    for rx in (_TIME_RX, _DATE_RX, _BARE_TIME_RX, _BARE_DATE_RX, _RUT_RX,
               _OPNR_RX, _LONGID_RX, _BANKNOISE_RX, _MONTO_RX, _CONNECTOR_RX):
        desc = rx.sub("", desc)
    desc = _DOUBLE_COMMA_RX.sub(", ", desc)
    desc = _WS_RX.sub(" ", desc)
    desc = _TRAIL_RX.sub("", desc)
    return desc.strip()


# canonical_key: a case/accent/punctuation-insensitive form of the *display*
# description, used as the dedup key (stored in original_description) by the
# BancoEstado PDF parsers, whose standard and provisional layouts describe the
# same movement with different casing/punctuation; collapsing those to one key
# lets date+amount+account+original_description match across both layouts. BICE
# compacts it further; see bice_dedup_key.
_CANON_ACCENTS = str.maketrans("ÁÉÍÓÚÜÑáéíóúüñ", "AEIOUUNAEIOUUN")
_CANON_STRIP_RX = re.compile(r"[^A-Z0-9 ]+")


def canonical_key(display):
    s = (display or "").upper().translate(_CANON_ACCENTS)
    s = _CANON_STRIP_RX.sub(" ", s)
    return _WS_RX.sub(" ", s).strip()


# Categories that represent money coming IN. On a BICE "Abonos" (credit) row the
# money is incoming, so anything the description-only classifier books as an
# expense-type is a misread and defaults to 'deposit'. 'refund' (devolución) is
# income too, so an incoming refund stays 'refund' instead of being coerced.
_INCOME_CATEGORIES = frozenset(("deposit", "paycheck", "investment", "refund"))


# ----------------------------------------------------------------------------
# SimpleClassifier (port of src/simpleClassifier.cpp) — first match wins.
# ----------------------------------------------------------------------------
_CLASSIFIER_RULES = [
    (r"sueldo|remuneraci[oó]n|honorario|n[oó]mina|liquidaci[oó]n\s*sueldo|haberes", "paycheck"),
    (r"inversi[oó]n|corredores|fintual|deposito\s*a\s*plazo|fondos?\s*mutuos?|\bffmm\b|cuenta\s*2", "investment"),
    # A refund (devolución) is money coming back to you — income. Before the
    # 'deposit' and merchant rules so "Devolución <merchant>" books as 'refund'.
    (r"devoluci[oó]n", "refund"),
    # "Cargo por abono/pago de tarjeta de crédito": here "abono" is the card being
    # paid down, so this has to outrank the 'deposit' rule's \babono\b.
    (r"abono\s*/\s*pago\s+de\s+tarjeta", "card payment"),
    (r"\babono\b|dep[oó]sito|reembolso|traspaso\s+de\b|\btef\s+de\b|transf(?:erencia)?\s+de\b", "deposit"),
    (r"lider|walmart|unimarc|jumbo|tottus|ekono|(?:santa|sta)\s*isabel|mayorista\s*10|esencia\s*vegana|laicao|liquimax|(?<!ali)\bexpress\b|hiper|cugat|soda\s*marina", "groceries"),
    (r"farmacias?\s*(?:ahumada|cruz\s*verde|salcobrand|knop|dr\.?\s*simi)|\bfcia\b|fasa|cruz\s*verde|salcobrand|ahumada", "drugstore"),
    (r"uber\s*eats|mcdonald|burger\s*king|starbucks|papa\s*john|domino|dunkin|subway|\bkfc\b|juan\s*maestro|tarragona|pizza|rappi|pedidos\s*ya|cornershop|ifood|doggis|restauran|schop\s*dog", "food delivery"),
    (r"\bcopec\b|\bshell\b|petrobras|\benex\b|gasolinera|combustible|estaci[oó]n\s*de\s*servicio", "gas"),
    (r"\befe\b|uber(?!\s*eats)|cabify|didi|\bbeat\b|c[oó]ndor|tur\s*bus|\bbip!?\b|metro\s*s\.?a|recarga\s*bip|red\s*movilidad", "transport"),
    # Intercity/air travel, kept apart from day-to-day 'transport'. Mirrors the
    # tabular classifier's 'trip' rule so a PDF and an XLSX of the same card
    # bucket these merchants identically.
    (r"\bpasaje|latam\s*airlines?|sky\s*airline|jetsmart|despegar|booking\.?com|airbnb|expedia", "trip"),
    (r"enel|chilquinta|\bcge\b|aguas\s*andinas|aguas\b|esval|essbio|entel|movistar|tel[eé]f[oó]nica|claro|\bwom\b|\bvtr\b|mundo\s*pac[ií]fico|\bgtd\b|telsur|metrogas|gas\s*natural|lipigas|abastible", "utilities"),
    (r"cl[ií]nica|hospital|isapre|fonasa|colmena|consalud|banm[eé]dica|vida\s*tres|megasalud|integram[eé]dica|red\s*salud|dental|[oó]ptica|laboratorio|consulta", "healthcare"),
    (r"universidad|colegio|instituto|escuela|jard[ií]n\s*infantil|\bduoc\b|\binacap\b|\baiep\b|matr[ií]cula|arancel|mensualidad\s*escolar", "education"),
    (r"netflix|spotify|disney|\bhbo\b|amazon\s*prime|prime\s*video|youtube\s*premium|\bsteam\b|playstation|\bxbox\b|nintendo|cineplanet|cinemark|cinepolis|hoyts|apple\.com|google\s*play", "subscription"),
    (r"aliexpress|alibaba|\btemu\b|\bshein\b|\bwish\b|banggood|gearbest|dhgate|\bebay\b", "online shopping"),
    # Mercado Libre is a marketplace of arbitrary goods -> plain 'purchase',
    # ahead of 'retail' (which keeps the Mercado Pago forms for the unrelated
    # merchants that bill through it). Mirrors the tabular classifier.
    (r"mercado\s*libr", "purchase"),
    (r"rosen|decathlon|\bh&?m\b|pc\s*factory|falabella|ripley|paris|la\s*polar|hites|abcdin|sodimac|homecenter|\beasy\b|construmart|imperial|\bcorona\b|\bikea\b|amazon|merpago|mercado\s*pago|\bdbs\b", "retail"),
    (r"\bzara\b|\bnike\b|\badidas\b|\bpuma\b|\bbata\b|hush\s*puppies|tricot|fashion|forever\s*21|flores", "clothes"),
    (r"\bseguro\b|seguros|mapfre|liberty|bci\s*seguros|chilena\s*consolidada|metlife|zurich|\bhdi\b", "insurance"),
    (r"transferencia|\btransf\b|\btrf\b|\btef\b|\btraspaso\b", "bank transfer"),
    (r"\bgiro\b|cajero\s*autom[aá]tico|\batm\b|redbanc|retiro", "withdraw cash"),
    (r"pago\s*tarjeta|pago\s*tc|pago.*cr[eé]dito|compra\s+nacional|compra\s+internacional|\bpos\b", "card payment"),
    (r"pago\s*en\s*l[ií]nea|pago.*internet|webpay|servipag|sencillito|caja\s*vecina|paypal|transbank", "online payment"),
    (r"comisi[oó]n(?:es)?|amortizaci[oó]n|impuesto|inter[eé]ses|cargo\s*mantenci[oó]n|costo\s*mantenci[oó]n|mantenci[oó]n", "bank comission"),
    (r"\bcompra\b|\bcuotas?\b", "purchase"),
]
_CLASSIFIER = [(re.compile(p, _IC), c) for p, c in _CLASSIFIER_RULES]


def classify(description):
    for rx, cat in _CLASSIFIER:
        if rx.search(description):
            return cat
    return "others"


def _direction_category(raw_desc, incoming):
    # Reconcile the description-only classifier with the direction the statement
    # states via its Cargos/Abonos columns. An incoming (Abonos) movement must
    # book as income, so anything the classifier read as an expense-type falls
    # back to 'deposit'; an outgoing (Cargos) movement the classifier read as
    # income ('deposit'/'paycheck'/'refund') is a misread and becomes 'bank
    # transfer' so a money-out row never counts as income.
    category = classify(raw_desc)
    if incoming:
        if category not in _INCOME_CATEGORIES:
            category = "deposit"
    elif category in ("deposit", "paycheck", "refund"):
        category = "bank transfer"
    return category


# ----------------------------------------------------------------------------
# BICE debit parser (port of src/banks/bice.cpp)
# ----------------------------------------------------------------------------
# Handles both BICE cartola layouts: the official one has an "N° operación"
# column (an operation number, or "-") between the Cargos/Abonos section and the
# description; the "cartola provisoria" has NO such column — the description
# follows the section directly. The op group is therefore OPTIONAL and matches
# only a run of digits or a dash, so on the provisional layout it can't swallow
# the first word of the description (which would drop e.g. "Transferencia" or
# "Devolucion" and wreck the category).
_BICE_ROW_START_RX = re.compile(
    r"^\s*\d{1,2}\s+[A-Za-zñÑ]{3,}\.?\s+\d{4}\s+(?:Cargos|Abonos)\b", _IC)
_BICE_ROW_RX = re.compile(
    r"^(?P<day>\d{1,2})\s+(?P<mon>[A-Za-zñÑ]{3,})\.?\s+(?P<year>\d{4})\s+"
    r"(?P<section>Cargos|Abonos)\s+"
    r"(?:(?P<op>\d+|-)\s+)?"
    r"(?P<desc>.*?)\s+\$\s*(?P<amount>-?[\d\.,]+)\b", _IC)
# Later pages can print the footer double-struck ("PPáággiinnaa 02 ddee 22").
_BICE_PAGE_FOOTER_RX = re.compile(r"^P+á+g+i+n+a+\s")

# Official cartolas (PDF and XLSX) print "Cargos" on every row, money in included,
# so a description opening with "Abono" means incoming whatever that column says.
_BICE_ABONO_RX = re.compile(r"^abono\b", _IC)

# An outgoing transfer reads "Transferencia de <holder> Rut .. desde Banco BICE a
# <recipient> Rut .. a Cuenta .. de <bank>, el <date> ..."; only the recipient is
# worth keeping. \s* on the anchors because official exports lose the space where
# BICE wrapped the line ("KarenDembowski", "Cuenta Vistade").
_BICE_TRANSFER_RX = re.compile(
    r"^Transferencia\s+de\b.*?desde\s*Banco\s*BICE\s*a\s+(?P<recipient>.+?)\s*Rut\s+\d", _IC)
# Noise on card-payment and salary rows. BICE-only, so not in clean_description.
_BICE_CHANNEL_RX = re.compile(r",?\s*a\s+trav[eé]s\s+del\s+canal\s*digital\b.*$", _IC)
_BICE_ORIGINATOR_RX = re.compile(r"\boriginador\s+Rut:?\s*[\d.]+-[\dkK]\s+Nombre:\s*", _IC)
_BICE_NREF_RX = re.compile(r"\(N\.?\s*Ref:?\s*\d*\)\.?", _IC)


def clean_bice_description(raw_desc):
    transfer = _BICE_TRANSFER_RX.search(raw_desc)
    if transfer:
        return "Transferencia a " + transfer.group("recipient")
    desc = raw_desc
    for rx in (_BICE_CHANNEL_RX, _BICE_ORIGINATOR_RX, _BICE_NREF_RX):
        desc = rx.sub("", desc)
    return clean_description(desc)


def bice_dedup_key(display):
    # The same movement reads "Karen Dembowski" in the provisional export and
    # "KarenDembowski" in the official one, so spacing can't be part of the key.
    return canonical_key(display).replace(" ", "")


def parse_bice_debit(pages):
    out = []

    def flush(row):
        if not row:
            return
        m = _BICE_ROW_RX.search(row)
        if not m:
            return
        mon = spanish_month(m.group("mon"))
        if mon == 0:
            return
        day = int(m.group("day"))
        year = int(m.group("year"))
        # The amount closes the row's first printed line, so what wraps below it
        # (the recipient, on a transfer) comes after the match.
        raw_desc = simplified(m.group("desc") + " " + row[m.end():])
        # BICE prints direction in a Cargos/Abonos column: Abonos = money in,
        # Cargos = money out. Use it so a received transfer books as income
        # ('deposit') and a sent one as an expense ('bank transfer'), instead of
        # trusting description wording alone — the classifier's deposit rule only
        # catches "...DE" and misses BICE's common "TRANSFERENCIA DESDE ...",
        # which then wrongly lands as an outgoing 'bank transfer'. The column
        # can't be trusted to say Abonos, though; see _BICE_ABONO_RX.
        section_is_abono = m.group("section").lower().startswith("abono")
        incoming = section_is_abono or _BICE_ABONO_RX.match(raw_desc)
        category = _direction_category(raw_desc, incoming)
        display = clean_bice_description(raw_desc)
        # `description` is the purified text and is what the user edits.
        # `original` is its spacing-free key: the importer freezes it in
        # `original_description` as the dedup anchor, so it stays put even after
        # the user edits `description`. Dedup keys on
        # date+amount+account+original_description (all stable); category is
        # left out of the key so the user can recategorize without a re-import
        # duplicating the row.
        out.append({
            "date": "%04d-%02d-%02d" % (year, mon, day),
            "amount": round(abs(parse_clp_amount(m.group("amount")))),
            "category": category,
            "description": display,
            "original": bice_dedup_key(display),
        })

    current = ""
    reached_end = False
    for page in pages:
        if reached_end:
            break
        for raw in page.split("\n"):
            line = raw.strip()
            if _BICE_PAGE_FOOTER_RX.match(line):
                break
            if "Saldos diarios" in line:
                reached_end = True
                break
            if not line:
                continue
            if _BICE_ROW_START_RX.search(line):
                flush(current)
                current = line
            elif current:
                current += " " + line
            # else: pre-table noise (page header, summary) — drop.
    flush(current)
    return out


# ----------------------------------------------------------------------------
# Chile parser (port of src/banks/chile.cpp)
# ----------------------------------------------------------------------------
_CHILE_DESDE_RX = re.compile(r"DESDE\s*:?\s*\d{1,2}/\d{1,2}/(?P<from>\d{4})", _IC)
_YEAR_RX = re.compile(r"\b(20\d{2})\b")


def _chile_statement_year(pages):
    for p in pages:
        m = _CHILE_DESDE_RX.search(p)
        if m:
            return int(m.group("from"))
    if pages:
        m = _YEAR_RX.search(pages[0])
        if m:
            return int(m.group(1))
    return _CURRENT_YEAR


# The cartola (cuenta corriente / cuenta vista / línea de crédito) has THREE
# money columns — CARGOS | ABONOS | SALDO — and a running balance is printed on
# only some rows. Plain text extraction loses the column a number sits in, so a
# balance gets mistaken for the movement amount. We use word x-positions
# instead. There are two cartola layouts: the "official" PDF (header "FECHA
# DIA/MES ... O CARGOS O ABONOS SALDO", dates as DD/MM) and the "provisional"
# web export (header "Cargos (CLP) Abonos (CLP) Saldo (CLP)", dates as
# DD/MM/YYYY). Both are handled the same way: numbers are right-aligned per
# column, so a number belongs to the column whose header anchor is the
# right-most one at or left of the number. Keep the cargo, else the abono,
# ignoring the saldo — mirroring the XLSX cartola reader in tabular.js (cargo =>
# outgoing, abono => incoming).
_CARTOLA_DATE_TOKEN_RX = re.compile(r"^(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?$")
_NUM_TOKEN_RX = re.compile(r"^-?\d[\d.,]*$")


def _word_center(w):
    return (w["x0"] + w["x1"]) / 2.0


def _group_words_to_lines(words, y_tol=3.0):
    lines = []
    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
        if lines and abs(lines[-1]["top"] - w["top"]) <= y_tol:
            lines[-1]["words"].append(w)
        else:
            lines.append({"top": w["top"], "words": [w]})
    for ln in lines:
        ln["words"].sort(key=lambda w: w["x0"])
        ln["text"] = " ".join(w["text"] for w in ln["words"])
    return lines


def _first_data_row_index(lines):
    for i, ln in enumerate(lines):
        if ln["words"] and _CARTOLA_DATE_TOKEN_RX.match(ln["words"][0]["text"]):
            return i
    return len(lines)


def _detect_cartola_columns(lines):
    # Locate the CARGOS / ABONOS / SALDO header anchors by word position, scanning
    # only the header region (lines before the first data row). This avoids both
    # the page footer ("OTROS ABONOS OTROS CARGOS ...") and the summary block
    # ("Total Cargos Total Abonos ..."); for each label we keep the right-most
    # occurrence, which is the real column header rather than a summary label.
    head = lines[:_first_data_row_index(lines)] or lines
    cargo = abono = saldo = None
    cargo_x0 = abono_x0 = saldo_x0 = -1.0
    for ln in head:
        for w in ln["words"]:
            t = w["text"].upper()
            if t == "CARGOS" and w["x0"] > cargo_x0:
                cargo, cargo_x0 = _word_center(w), w["x0"]
            elif t == "ABONOS" and w["x0"] > abono_x0:
                abono, abono_x0 = _word_center(w), w["x0"]
            elif t == "SALDO" and w["x0"] > saldo_x0:
                saldo, saldo_x0 = _word_center(w), w["x0"]
    if cargo is None or abono is None:
        return None
    if saldo is None:
        saldo = abono + (abono - cargo)
    # Sorted (anchor, label); a number is assigned to the right-most anchor at or
    # left of its center (numbers are right-aligned within their column).
    return sorted([(cargo, "cargo"), (abono, "abono"), (saldo, "saldo")])


def _assign_money_column(center, anchors):
    chosen = None
    for x, label in anchors:
        if center >= x - 3.0:
            chosen = label
    return chosen


def parse_chile_cartola(text_pages, word_pages):
    year = _chile_statement_year(text_pages)
    lines = []
    for words in word_pages:
        lines.extend(_group_words_to_lines(words))

    anchors = _detect_cartola_columns(lines)
    if anchors is None:
        return []

    out = []
    for ln in lines:
        if "saldo final" in ln["text"].lower():
            break
        ws = ln["words"]
        if not ws:
            continue
        m = _CARTOLA_DATE_TOKEN_RX.match(ws[0]["text"])
        if not m:
            continue
        day, mon = int(m.group(1)), int(m.group(2))
        if not (1 <= mon <= 12 and 1 <= day <= 31):
            continue
        yy = m.group(3)
        yr = year if yy is None else (2000 + int(yy) if len(yy) == 2 else int(yy))

        cargo = abono = None
        desc_words = []
        for w in ws[1:]:
            t = w["text"]
            col = (_assign_money_column(_word_center(w), anchors)
                   if _NUM_TOKEN_RX.match(t) else None)
            if col is None:
                desc_words.append(t)
                continue
            val = round(abs(parse_clp_amount(t)))
            if col == "cargo":
                cargo = val
            elif col == "abono":
                abono = val
            # saldo (running balance) is ignored.

        raw_desc = simplified(" ".join(desc_words))
        if cargo is not None:
            amount = cargo
            category = ("bank transfer" if re.search(r"TRASPASO\s+A:", raw_desc, _IC)
                        else classify(raw_desc))
        elif abono is not None:
            amount = abono
            category = ("deposit" if re.search(r"TRASPASO\s+DE:", raw_desc, _IC)
                        else classify(raw_desc))
        else:
            # Only a balance on this row (e.g. SALDO INICIAL) — not a movement.
            continue

        out.append({
            "date": "%04d-%02d-%02d" % (yr, mon, day),
            "amount": amount,
            "category": category,
            "description": clean_description(raw_desc),
        })
    return out


def parse_chile(text_pages, word_pages):
    # Banco de Chile ships several statement shapes under one bank id. Detect by
    # content rather than the user-declared account type, which is often
    # mislabeled (e.g. a línea de crédito set up as a "credit" account). Match on
    # distinctive document titles/headers, NOT loose substrings — "Tarjeta de
    # Crédito" and "Internacional" also appear inside cartola transaction
    # descriptions and legal fine print.
    up = "\n".join(text_pages).upper()
    if "DE CUENTA INTERNACIONAL DE TARJETA" in up:
        return parse_chile_card_international(text_pages)
    if "NO FACTURADOS" in up:                       # provisional / unbilled card
        return parse_chile_card_unbilled(text_pages)
    if "DE CUENTA NACIONAL DE TARJETA" in up or "PERÍODO ACTUAL" in up \
            or "PERIODO ACTUAL" in up:              # official billed card
        return parse_chile_credit(text_pages)
    return parse_chile_cartola(text_pages, word_pages)  # cartola (debit / línea)


# --- Credit card: official billed statement ("PERÍODO ACTUAL") --------------
# Row: "<CITY> <DD/MM/YY> <auth> <merchant> $<orig> $<clp> <cur>/<tot> $<cuota>".
# The city can be an alphanumeric code (e.g. "11001SANTI"), so it allows digits;
# payment rows ("<DD/MM/YY> ... Pago Pesos TEF $ -..."), which have no leading
# city, are intentionally skipped (a card payment is a transfer, not a expense).
_CHILE_CREDIT_SECTION_RX = re.compile(r"PER[ÍI]ODO\s+ACTUAL", _IC)
_CHILE_CREDIT_ROW_RX = re.compile(
    r"^(?P<city>[A-Z0-9][A-Z0-9\s\.&\-]+?)\s+"
    r"(?P<date>\d{2}/\d{2}/\d{2})\s+"
    r"(?P<auth>\d{6,})\s+"
    r"(?P<merchant>.+?)\s+"
    r"\$\s*(?P<orig>-?[\d\.,]+)\s+"
    r"\$\s*(?P<clp>-?[\d\.,]+)\s+"
    r"(?P<cur>\d{1,2})/(?P<tot>\d{1,2})\s+"
    r"\$\s*(?P<cuotaAmt>-?[\d\.,]+)\s*$")
_CHILE_CREDIT_ROW_START_RX = re.compile(
    r"^[A-Z0-9][A-Z0-9\s\.&\-]+?\s+\d{2}/\d{2}/\d{2}\s+\d{6,}\b")


def _add_months(year, month, day, n):
    # Mirror QDate::addMonths: advance by whole months, clamping the day.
    total = (year * 12 + (month - 1)) + n
    y, m = divmod(total, 12)
    m += 1
    d = min(day, _DAYS_IN_MONTH[m] + (1 if (m == 2 and _is_leap(y)) else 0))
    return y, m, d


def _is_leap(y):
    return y % 4 == 0 and (y % 100 != 0 or y % 400 == 0)


_DAYS_IN_MONTH = {1: 31, 2: 28, 3: 31, 4: 30, 5: 31, 6: 30,
                  7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31}


def parse_chile_credit(pages):
    out = []

    def flush(row):
        if not row:
            return
        m = _CHILE_CREDIT_ROW_RX.search(row)
        if not m:
            return
        ymd = m.group("date").split("/")
        if len(ymd) != 3:
            return
        dd, mm, yy = int(ymd[0]), int(ymd[1]), int(ymd[2])
        base_year = 2000 + yy
        if not (1 <= mm <= 12 and 1 <= dd <= 31):
            return
        merchant = simplified(m.group("merchant"))
        tot = max(1, int(m.group("tot")))
        cuota_amt = round(abs(parse_clp_amount(m.group("cuotaAmt"))))
        clean = clean_description(merchant)
        cat = classify(merchant)
        # One transaction per installment, one month apart from the purchase.
        for i in range(tot):
            y, mo, d = _add_months(base_year, mm, dd, i)
            out.append({
                "date": "%04d-%02d-%02d" % (y, mo, d),
                "amount": cuota_amt,
                "category": cat,
                "description": "%s (cuota %d/%d)" % (clean, i + 1, tot),
            })

    current = ""
    in_section = False
    for page in pages:
        for raw in page.split("\n"):
            line = raw.strip()
            if not in_section:
                if _CHILE_CREDIT_SECTION_RX.search(line):
                    in_section = True
                continue
            if not line:
                continue
            if _CHILE_CREDIT_ROW_START_RX.search(line):
                flush(current)
                current = line
            elif current:
                current += " " + line
    flush(current)
    return out


# --- Credit card: provisional / unbilled statement ("No Facturados") --------
# These list pending (not-yet-billed) movements with a SINGLE money column,
# "Montos ($)", formatted US-style (comma thousands, no decimals). Negative
# amounts are payments/refunds — skipped, like the billed statement above.
# Row: "<DD/MM/YYYY> <card token> <desc...> <cur>/<tot> <amount>".
_CARD_UNBILLED_ROW_RX = re.compile(
    r"^(?P<date>\d{2}/\d{2}/\d{4})\s+\S+\s+(?P<desc>.+?)\s+"
    r"\d{1,2}/\d{1,2}\s+(?P<amount>-?[\d,]+)\s*$")


def _parse_grouped_commas(raw):
    # US-style integer: comma thousands, no decimals ("50,000" -> 50000).
    s = re.sub(r"[^0-9\-]", "", raw)
    return 0 if s in ("", "-") else int(s)


def parse_chile_card_unbilled(pages):
    out = []
    for page in pages:
        for raw in page.split("\n"):
            m = _CARD_UNBILLED_ROW_RX.match(raw.strip())
            if not m:
                continue
            amount = _parse_grouped_commas(m.group("amount"))
            if amount <= 0:        # payments/refunds are negative — skip.
                continue
            dd, mm, yy = (int(x) for x in m.group("date").split("/"))
            if not (1 <= mm <= 12 and 1 <= dd <= 31):
                continue
            desc = simplified(m.group("desc"))
            out.append({
                "date": "%04d-%02d-%02d" % (yy, mm, dd),
                "amount": amount,
                "category": classify(desc),
                "description": clean_description(desc),
            })
    return out


# --- Credit card: international statement (USD) -----------------------------
# Row: "<num> <reference> <DD/MM/YY> <desc...> <país> <monto origen> <monto US$>".
# The two trailing amounts are the origin-currency value and the USD value; we
# keep the USD one (rounded). These amounts are dollars, not CLP — by request
# they're stored as-is, tagged "(USD)" in the description so they're identifiable
# in CLP reports. Payment rows have a single (negative) amount and are skipped.
_CARD_INTL_ROW_RX = re.compile(
    r"^(?P<num>\d{3,})\s+(?P<ref>\S+)\s+(?P<date>\d{2}/\d{2}/\d{2})\s+"
    r"(?P<desc>.+?)\s+-?[\d\.,]+\s+(?P<usd>-?[\d\.,]+)\s*$")


def parse_chile_card_international(pages):
    out = []
    for page in pages:
        for raw in page.split("\n"):
            m = _CARD_INTL_ROW_RX.match(raw.strip())
            if not m:
                continue
            usd = round(abs(parse_clp_amount(m.group("usd"))))
            if usd <= 0:
                continue
            dd, mm, yy = (int(x) for x in m.group("date").split("/"))
            if not (1 <= mm <= 12 and 1 <= dd <= 31):
                continue
            desc = simplified(m.group("desc"))
            out.append({
                "date": "%04d-%02d-%02d" % (2000 + yy, mm, dd),
                "amount": usd,
                "category": classify(desc),
                "description": clean_description(desc) + " (USD)",
            })
    return out


# ----------------------------------------------------------------------------
# Santander debit parser (port of src/banks/santander.cpp)
# ----------------------------------------------------------------------------
_SANT_ROW_START_RX = re.compile(r"^\s*\d{1,2}/\d{1,2}\b")
_SANT_ROW_RX = re.compile(
    r"^(?P<date>\d{1,2}/\d{1,2})\s+"
    r"(?P<desc>.+?)\s+"
    r"(?P<amount>-?[\d\.,]+)\s+"
    r"(?P<balance>-?[\d\.,]+)\s*$")
_SANT_PERIOD_RX = re.compile(
    r"\b\d{1,2}/\d{1,2}/(?P<from>\d{4})\s+\d{1,2}/\d{1,2}/(?P<to>\d{4})\b")


def _santander_year(pages):
    for p in pages:
        m = _SANT_PERIOD_RX.search(p)
        if m:
            return int(m.group("from"))
    return _CURRENT_YEAR


def parse_santander_debit(pages):
    out = []
    year = _santander_year(pages)

    def flush(row):
        if not row:
            return
        m = _SANT_ROW_RX.search(row)
        if not m:
            return
        dm = m.group("date").split("/")
        if len(dm) != 2:
            return
        day, mon = int(dm[0]), int(dm[1])
        if not (1 <= mon <= 12 and 1 <= day <= 31):
            return
        raw_desc = simplified(m.group("desc"))
        out.append({
            "date": "%04d-%02d-%02d" % (year, mon, day),
            "amount": round(abs(parse_clp_amount(m.group("amount")))),
            "category": classify(raw_desc),
            "description": clean_description(raw_desc),
        })

    current = ""
    for page in pages:
        for raw in page.split("\n"):
            line = raw.strip()
            if not line:
                continue
            if _SANT_ROW_START_RX.search(line):
                flush(current)
                current = line
            elif current:
                current += " " + line
    flush(current)
    return out


# ----------------------------------------------------------------------------
# BancoEstado debit parser (port of src/banks/estado.cpp)
# ----------------------------------------------------------------------------
# Standard cartola: "<DD>/<Mon> <op> <description...> $<amount> $<balance>"
_ESTADO_STD_ROW_START_RX = re.compile(r"^\s*\d{1,2}/[A-Za-zñÑ]{3,}\.?\s+\d+\b", _IC)
_ESTADO_STD_ROW_RX = re.compile(
    r"^(?P<day>\d{1,2})/(?P<mon>[A-Za-zñÑ]{3,})\.?\s+"
    r"(?P<op>\d+)\s+"
    r"(?P<desc>.+?)\s+"
    r"\$\s*(?P<amount>-?[\d\.,]+)\s+"
    r"\$\s*(?P<balance>-?[\d\.,]+)", _IC)
_ESTADO_STD_HEADER_RX = re.compile(
    r"Cartola\s+\w+\s+\d+\s+\d{1,2}/\d{1,2}/(?P<year>\d{4})", _IC)
# Provisional cartola: "<DD/MM/YYYY> <op> <desc...> <cargo> <abono> <balance>".
# The three money columns are always the row's LAST three numbers, so the desc
# is greedy and the amounts are anchored to end-of-row. A non-greedy desc would
# let a description that ends in a digit (e.g. "PAGO RANCAGUA 5") donate that
# digit to the Cargos column and shift every amount one place right.
_ESTADO_PROV_ROW_START_RX = re.compile(r"^\s*\d{1,2}/\d{1,2}/\d{4}\s+\d+\b")
_ESTADO_PROV_ROW_RX = re.compile(
    r"^(?P<day>\d{1,2})/(?P<mon>\d{1,2})/(?P<year>\d{4})\s+"
    r"(?P<op>\d+)\s+"
    r"(?P<desc>.+)\s+"
    r"(?P<cargo>-?[\d\.,]+)\s+"
    r"(?P<abono>-?[\d\.,]+)\s+"
    r"(?P<balance>-?[\d\.,]+)\s*$")
# BancoEstado CuentaRUT descriptions carry a destination account/RUT number on
# transfers ("TEF A CONDOMINIO EL ARZON 74784291") and a HH:MM + year-month tail
# on ATM rows ("GIRO CAJERO AUTOMATICO 11:17 2026-02"). clean_description already
# strips times, full dates and formatted RUTs; also drop the bare account number
# (8+ digits) and the year-month remnant so the display text stays clean.
_ESTADO_ACCT_ID_RX = re.compile(r"\b\d{8,}\b")
_ESTADO_YEARMONTH_RX = re.compile(r"\b20\d{2}-\d{1,2}\b")
# Repeated column headers ("Fecha N° Operación Descripción ...") and the page
# title reappear on later pages; skip them so they don't get appended as a tail
# to the previous row. No movement row or wrapped description fragment matches.
_ESTADO_HEADER_LINE_RX = re.compile(r"Descripci[oó]n|CUENTARUT|^\s*Fecha\b", _IC)
_ESTADO_SALDO_ANTERIOR_RX = re.compile(r"Saldo\s+Anterior\s*\$?\s*(-?[\d\.,]+)", _IC)


def _estado_clean(desc):
    desc = clean_description(desc)
    desc = _ESTADO_ACCT_ID_RX.sub("", desc)
    desc = _ESTADO_YEARMONTH_RX.sub("", desc)
    desc = _WS_RX.sub(" ", desc)
    return _TRAIL_RX.sub("", desc).strip()


def _estado_saldo_anterior(pages):
    for p in pages:
        m = _ESTADO_SALDO_ANTERIOR_RX.search(p)
        if m:
            return parse_clp_amount(m.group(1))
    return None


def _estado_standard_year(pages):
    for p in pages:
        m = _ESTADO_STD_HEADER_RX.search(p)
        if m:
            return int(m.group("year"))
    if pages:
        m = _YEAR_RX.search(pages[0])
        if m:
            return int(m.group(1))
    return _CURRENT_YEAR


def _estado_append_tail(raw_desc, row, match):
    # Append any wrap text that appears after the matched balance column.
    tail = row[match.end("balance"):].strip()
    if tail:
        return raw_desc + " " + tail
    return raw_desc


def parse_estado_standard(pages):
    out = []
    year = _estado_standard_year(pages)
    # The official cartola has three money columns (Abonos | Cargos | Saldo) but
    # only ever fills one of Abonos/Cargos per row, so plain text loses which one
    # the single movement value sat in. The running Saldo does not: it rises on an
    # Abono (money in) and falls on a Cargo (money out), so the sign of the change
    # against the previous balance gives the direction the description can't. The
    # first row compares against the header's "Saldo Anterior"; if that is missing
    # the classifier decides the first row's direction as a fallback.
    prev = [_estado_saldo_anterior(pages)]

    def flush(row):
        if not row:
            return
        m = _ESTADO_STD_ROW_RX.search(row)
        if not m:
            return
        day = int(m.group("day"))
        mon = spanish_month(m.group("mon"))
        if mon == 0 or not (1 <= day <= 31):
            return
        raw_desc = _estado_append_tail(simplified(m.group("desc")), row, m)
        balance = parse_clp_amount(m.group("balance"))
        if prev[0] is None:
            incoming = classify(raw_desc) in _INCOME_CATEGORIES
        else:
            incoming = balance > prev[0]
        prev[0] = balance
        display = _estado_clean(raw_desc)
        out.append({
            "date": "%04d-%02d-%02d" % (year, mon, day),
            "amount": round(abs(parse_clp_amount(m.group("amount")))),
            "category": _direction_category(raw_desc, incoming),
            "description": display,
            "original": canonical_key(display),
        })

    current = ""
    reached_end = False
    for page in pages:
        if reached_end:
            break
        for raw in page.split("\n"):
            line = raw.strip()
            if not line:
                continue
            if "subtotal" in line.lower():
                reached_end = True
                break
            if _ESTADO_HEADER_LINE_RX.search(line):
                continue
            if _ESTADO_STD_ROW_START_RX.search(line):
                flush(current)
                current = line
            elif current:
                current += " " + line
    flush(current)
    return out


def parse_estado_provisional(pages):
    out = []

    def flush(row):
        if not row:
            return
        m = _ESTADO_PROV_ROW_RX.search(row)
        if not m:
            return
        day = int(m.group("day"))
        mon = int(m.group("mon"))
        year = int(m.group("year"))
        if not (1 <= mon <= 12 and 1 <= day <= 31):
            return
        raw_desc = simplified(m.group("desc"))
        cargo = parse_clp_amount(m.group("cargo"))
        abono = parse_clp_amount(m.group("abono"))
        # Cargos and Abonos are separate signed columns with a 0 in the unused
        # one, so the non-zero column gives the direction directly (Abono =>
        # money in, Cargo => money out) without trusting the description.
        incoming = abs(abono) > 0.0
        amount = round(abs(abono if incoming else cargo))
        display = _estado_clean(raw_desc)
        out.append({
            "date": "%04d-%02d-%02d" % (year, mon, day),
            "amount": amount,
            "category": _direction_category(raw_desc, incoming),
            "description": display,
            "original": canonical_key(display),
        })

    current = ""
    reached_end = False
    for page in pages:
        if reached_end:
            break
        for raw in page.split("\n"):
            line = raw.strip()
            if not line:
                continue
            if "subtotal" in line.lower():
                reached_end = True
                break
            if _ESTADO_HEADER_LINE_RX.search(line):
                continue
            if _ESTADO_PROV_ROW_START_RX.search(line):
                flush(current)
                current = line
            elif current:
                current += " " + line
    flush(current)
    return out


def parse_estado_debit(pages):
    is_provisional = bool(pages) and "últimos movimientos" in pages[0].lower()
    return parse_estado_provisional(pages) if is_provisional else parse_estado_standard(pages)


# ----------------------------------------------------------------------------
# Banco de Chile is handled specially in main(): it needs word x-positions and
# auto-detects cartola vs credit-card, so it isn't keyed by (bank, type) here.
PARSERS = {
    ("bice", "debit"): parse_bice_debit,
    ("estado", "debit"): parse_estado_debit,
    ("santander", "debit"): parse_santander_debit,
}
_IMPLEMENTED = "bice debit, chile debit, chile credit, estado debit, santander debit"


def main():
    argv = sys.argv[1:]
    if not argv:
        json.dump({"error": "usage: statement_extract.py <bank> <accountType> <file.pdf>"}, sys.stdout)
        return
    path = argv[-1]
    meta = [a.strip().lower() for a in argv[:-1]]
    # accountType arrives as debit | credit_national | credit_international |
    # investment; collapse any "credit*" variant to "credit" for parser routing.
    account_type = "credit" if any("credit" in a for a in meta) else "debit"
    bank = next((a for a in meta
                 if a != "debit" and not a.startswith("credit")), "")

    # Wise is CSV-only: its PDF ("exported-activities") carries a diagonal
    # watermark and a two-column layout that text extraction mangles, so we don't
    # parse it — the CSV export is complete and reliable.
    if bank == "wise":
        json.dump({"error": "Wise statements are only supported as CSV. In Wise, "
                            "export your transactions as CSV (not PDF) and import that."}, sys.stdout)
        return

    if bank != "chile":
        parser = PARSERS.get((bank, account_type))
        if parser is None:
            json.dump({"error": f"No PDF parser for bank='{bank}' type='{account_type}'. "
                                f"Implemented: {_IMPLEMENTED}. Add the bank's regexes in "
                                f"backend/parsers/statement_extract.py, or import a CSV/XLSX export."}, sys.stdout)
            return

    try:
        pages = extract_pages(path)
        if bank == "chile":
            transactions = parse_chile(pages, extract_word_pages(path))
        else:
            transactions = parser(pages)
    except Exception as e:
        json.dump({"error": f"{type(e).__name__}: {e}"}, sys.stdout)
        return

    json.dump(transactions, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
