#!/usr/bin/env python3
"""
Publication-Grade Word (.docx) Builder for Design Project I & II Report
Strictly conforms to Dr. M. Selvam's Institutional Format Specification:
- A4 paper (11906 x 16838 dxa), Left margin 1.5" (binding), Right/Top/Bottom 1.0"
- Black ink (#000000) for running body text; Times New Roman across all text
- Body matter: 12 pt, 1.5 line spacing, Fully Justified ("both")
- Chapter labels: 18 pt Bold Centered; Chapter Titles: 16 pt Bold Left-aligned
- Section headings (X.Y): 14 pt Bold Left-aligned; Subsections (X.Y.Z): 12 pt Bold
- Certificate & Abstract: 14 pt Times New Roman, Double line spacing (2.0), strict 1-page Abstract (v)
- Preliminary Section 1 (pp. 1-4): Unnumbered Cover, Certificate, Declaration, Acknowledgement
- Preliminary Section 2 (pp. v-x): Lowercase Roman numbering, black-bordered TOC/LOT/LOF
- Body Section 3 (Arabic Pages 1+): Running title header + #612322 maroon thick-thin double footer bar
- Chapter 2 Table 2.1: Exact #4F81BD header & #D0D8E8/#E9EDF4 alternating rows from Template p. 13
- References: Single spacing, left-aligned, alphabetical order, blue hyperlinked DOIs
- Appendices 1-3: Plagiarism Report, Publication Page, 3-5 pages Single-Spaced Source Code
- Native Word OMML equations (<m:oMath> / <m:oMathPara>) via Pandoc + two-pass exact page numbering
- Strict OOXML schema ordering validated against official validate.py XSD validator
"""

import os
import re
import glob
import copy
import shutil
import tempfile
import zipfile
import subprocess
from lxml import etree

import docx
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_LINE_SPACING
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ALIGN_VERTICAL
from docx.enum.section import WD_SECTION
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import qn, nsdecls

# ---------------------------------------------------------------------------
# Constants matching A4 & Institutional Margins
# ---------------------------------------------------------------------------
A4_W_DXA = 11906
A4_H_DXA = 16838
MARGIN_LEFT_DXA = 2160    # 1.50 inch
MARGIN_RIGHT_DXA = 1440   # 1.00 inch
MARGIN_TOP_DXA = 1440     # 1.00 inch
MARGIN_BOTTOM_DXA = 1440  # 1.00 inch
USABLE_W_DXA = A4_W_DXA - MARGIN_LEFT_DXA - MARGIN_RIGHT_DXA  # 8306 dxa (~5.768 inches)

REPORT_HEADER_TITLE = "MESSMATE: MONOCULAR TABLEWARE OPTOMETRY & DIETARY INTELLIGENCE"
CREST_LOGO = "report/assets/alliance_crest_logo.jpg"
BANNER_LOGO = "report/assets/alliance_header_banner.jpg"

# Exact institutional hex colors from template PDF streams
COLOR_BLACK = "000000"
COLOR_MAROON = "612322"      # 0.38 0.137 0.133 (Template p.12 double footer rule)
COLOR_TBL_HDR = "4F81BD"     # 0.31 0.506 0.741 (Template p.13 Table 2.1 header)
COLOR_TBL_ALT1 = "D0D8E8"    # 0.816 0.847 0.91 (Template p.13 Table 2.1 alt row)
COLOR_TBL_ALT2 = "E9EDF4"    # 0.914 0.929 0.957 (Template p.13 Table 2.1 alt row)
COLOR_LINK_BLUE = "0000FF"   # Standard link blue from Template p.14

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
M_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math"

# Official OOXML CT_* child sequence orders for guaranteed XSD schema validity
PPR_ORDER = [
    "pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl",
    "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens",
    "kinsoku", "wordWrap", "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN",
    "bidi", "adjustRightInd", "snapToGrid", "spacing", "ind", "contextualSpacing",
    "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment",
    "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange"
]

TBLPR_ORDER = [
    "tblStyle", "tblpPr", "tblOverlap", "bidiVisual", "tblStyleRowBandSize",
    "tblStyleColBandSize", "tblW", "jc", "tblCellSpacing", "tblInd", "tblBorders",
    "shd", "tblLayout", "tblCellMar", "tblLook", "tblCaption", "tblDescription", "tblPrChange"
]

TCPR_ORDER = [
    "cnfStyle", "tcW", "gridSpan", "hMerge", "vMerge", "tcBorders", "shd",
    "noWrap", "tcMar", "textDirection", "tcFitText", "vAlign", "hideMark",
    "headers", "cellIns", "cellDel", "cellMerge", "tcPrChange"
]

RPR_ORDER = [
    "rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike",
    "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid",
    "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz", "szCs",
    "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs",
    "em", "lang", "eastAsianLayout", "specVanish", "oMath", "rPrChange"
]


def _sort_xml_children(parent, order_list):
    rank = {f"{{{W_NS}}}{name}": idx for idx, name in enumerate(order_list)}
    children = list(parent)
    children.sort(key=lambda el: rank.get(el.tag, 999))
    for el in children:
        parent.remove(el)
    for el in children:
        parent.append(el)


# ---------------------------------------------------------------------------
# XML / Styling Low-Level Helpers
# ---------------------------------------------------------------------------
def set_rfonts(rPr, font_name="Times New Roman"):
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), font_name)
    rFonts.set(qn("w:hAnsi"), font_name)
    rFonts.set(qn("w:cs"), font_name)
    rFonts.set(qn("w:eastAsia"), font_name)


def add_run(p, text, font="Times New Roman", size_pt=12, bold=False, italic=False,
            underline=False, color=COLOR_BLACK, vert=None):
    run = p.add_run(text)
    run.font.name = font
    run.font.size = Pt(size_pt)
    run.bold = bold
    run.italic = italic
    if underline:
        run.underline = True
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    rPr = run._r.get_or_add_rPr()
    set_rfonts(rPr, font)
    if vert in ("superscript", "subscript"):
        va = OxmlElement("w:vertAlign")
        va.set(qn("w:val"), vert)
        rPr.append(va)
    _sort_xml_children(rPr, RPR_ORDER)
    return run


def style_paragraph(p, align="left", line_spacing=1.5, before_pt=0, after_pt=0,
                    keep_next=False, keep_together=False, page_break_before=False,
                    outline_level=None, left_indent_in=0.0, hanging_in=0.0):
    align_map = {
        "left": WD_ALIGN_PARAGRAPH.LEFT,
        "center": WD_ALIGN_PARAGRAPH.CENTER,
        "right": WD_ALIGN_PARAGRAPH.RIGHT,
        "both": WD_ALIGN_PARAGRAPH.JUSTIFY,
        "justify": WD_ALIGN_PARAGRAPH.JUSTIFY,
    }
    p.alignment = align_map.get(align, WD_ALIGN_PARAGRAPH.LEFT)
    pf = p.paragraph_format
    pf.space_before = Pt(before_pt)
    pf.space_after = Pt(after_pt)
    if line_spacing is not None:
        pf.line_spacing = line_spacing
        pf.line_spacing_rule = WD_LINE_SPACING.MULTIPLE if isinstance(line_spacing, float) and line_spacing != 1.0 else WD_LINE_SPACING.SINGLE
    if left_indent_in:
        pf.left_indent = Inches(left_indent_in)
    if hanging_in:
        pf.first_line_indent = Inches(-hanging_in)
    pf.keep_with_next = bool(keep_next)
    pf.keep_together = bool(keep_together)
    pf.page_break_before = bool(page_break_before)
    pPr = p._p.get_or_add_pPr()
    if outline_level is not None:
        ol = OxmlElement("w:outlineLvl")
        ol.set(qn("w:val"), str(outline_level))
        pPr.append(ol)
    _sort_xml_children(pPr, PPR_ORDER)
    return p


def add_hyperlink(p, text, url, size_pt=12, color=COLOR_LINK_BLUE):
    part = p.part
    r_id = part.relate_to(url, docx.opc.constants.RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    hl = OxmlElement("w:hyperlink")
    hl.set(qn("r:id"), r_id)
    r = OxmlElement("w:r")
    rPr = OxmlElement("w:rPr")
    set_rfonts(rPr, "Times New Roman")
    c_el = OxmlElement("w:color"); c_el.set(qn("w:val"), color); rPr.append(c_el)
    sz = OxmlElement("w:sz"); sz.set(qn("w:val"), str(int(size_pt * 2))); rPr.append(sz)
    szCs = OxmlElement("w:szCs"); szCs.set(qn("w:val"), str(int(size_pt * 2))); rPr.append(szCs)
    u = OxmlElement("w:u"); u.set(qn("w:val"), "single"); rPr.append(u)
    _sort_xml_children(rPr, RPR_ORDER)
    r.append(rPr)
    t = OxmlElement("w:t")
    t.text = text
    r.append(t)
    hl.append(r)
    p._p.append(hl)


def set_cell_shading(cell, fill_hex):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = tcPr.find(qn("w:shd"))
    if shd is not None:
        tcPr.remove(shd)
    tcPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="{fill_hex}"/>'))
    _sort_xml_children(tcPr, TCPR_ORDER)


def set_cell_margins(cell, top=50, bottom=50, left=80, right=80):
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = tcPr.find(qn("w:tcMar"))
    if tcMar is not None:
        tcPr.remove(tcMar)
    tcMar = OxmlElement("w:tcMar")
    for side, val in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:w"), str(val))
        el.set(qn("w:type"), "dxa")
        tcMar.append(el)
    tcPr.append(tcMar)
    _sort_xml_children(tcPr, TCPR_ORDER)


def set_table_borders(table, border_color="000000", sz="4", borderless=False):
    tblPr = table._tbl.tblPr
    tblBorders = tblPr.find(qn("w:tblBorders"))
    if tblBorders is not None:
        tblPr.remove(tblBorders)
    if borderless:
        xml = f'''<w:tblBorders {nsdecls("w")}>
            <w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>
            <w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>
        </w:tblBorders>'''
    else:
        xml = f'''<w:tblBorders {nsdecls("w")}>
            <w:top w:val="single" w:sz="{sz}" w:space="0" w:color="{border_color}"/>
            <w:left w:val="single" w:sz="{sz}" w:space="0" w:color="{border_color}"/>
            <w:bottom w:val="single" w:sz="{sz}" w:space="0" w:color="{border_color}"/>
            <w:right w:val="single" w:sz="{sz}" w:space="0" w:color="{border_color}"/>
            <w:insideH w:val="single" w:sz="{sz}" w:space="0" w:color="{border_color}"/>
            <w:insideV w:val="single" w:sz="{sz}" w:space="0" w:color="{border_color}"/>
        </w:tblBorders>'''
    tblPr.append(parse_xml(xml))
    _sort_xml_children(tblPr, TBLPR_ORDER)


def enforce_table_dxa_widths(table, col_widths_dxa):
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    tblPr = table._tbl.tblPr
    tblW = tblPr.find(qn("w:tblW"))
    if tblW is not None:
        tblPr.remove(tblW)
    tblW = OxmlElement("w:tblW")
    tblW.set(qn("w:w"), str(sum(col_widths_dxa)))
    tblW.set(qn("w:type"), "dxa")
    tblPr.append(tblW)

    tblLayout = tblPr.find(qn("w:tblLayout"))
    if tblLayout is not None:
        tblPr.remove(tblLayout)
    tblLayout = OxmlElement("w:tblLayout")
    tblLayout.set(qn("w:type"), "fixed")
    tblPr.append(tblLayout)
    _sort_xml_children(tblPr, TBLPR_ORDER)

    tblGrid = table._tbl.tblGrid
    for gc in list(tblGrid):
        tblGrid.remove(gc)
    for w in col_widths_dxa:
        gc = OxmlElement("w:gridCol")
        gc.set(qn("w:w"), str(int(w)))
        tblGrid.append(gc)

    for row in table.rows:
        trPr = row._tr.get_or_add_trPr()
        if trPr.find(qn("w:cantSplit")) is None:
            trPr.append(OxmlElement("w:cantSplit"))
        c_idx = 0
        for tc in row._tr.tc_lst:
            tcPr = tc.get_or_add_tcPr()
            span_el = tcPr.find(qn("w:gridSpan"))
            span = int(span_el.get(qn("w:val"))) if span_el is not None else 1
            w_sum = sum(col_widths_dxa[c_idx:c_idx + span])
            c_idx += span
            tcW = tcPr.find(qn("w:tcW"))
            if tcW is not None:
                tcPr.remove(tcW)
            tcW = OxmlElement("w:tcW")
            tcW.set(qn("w:w"), str(int(w_sum)))
            tcW.set(qn("w:type"), "dxa")
            tcPr.append(tcW)
            _sort_xml_children(tcPr, TCPR_ORDER)


def set_repeat_header_row(row):
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:tblHeader")) is None:
        trPr.append(OxmlElement("w:tblHeader"))


def setup_section_geometry(section, pg_fmt=None, pg_start=None,
                           show_header=False, show_footer=False, include_asac_footer=True):
    sectPr = section._sectPr
    section.page_width = Inches(A4_W_DXA / 1440.0)
    section.page_height = Inches(A4_H_DXA / 1440.0)
    section.left_margin = Inches(MARGIN_LEFT_DXA / 1440.0)
    section.right_margin = Inches(MARGIN_RIGHT_DXA / 1440.0)
    section.top_margin = Inches(MARGIN_TOP_DXA / 1440.0)
    section.bottom_margin = Inches(MARGIN_BOTTOM_DXA / 1440.0)
    section.header_distance = Inches(0.45)
    section.footer_distance = Inches(0.45)

    old_pn = sectPr.find(qn("w:pgNumType"))
    if old_pn is not None:
        sectPr.remove(old_pn)
    if pg_fmt is not None:
        pgNumType = OxmlElement("w:pgNumType")
        pgNumType.set(qn("w:fmt"), pg_fmt)
        if pg_start is not None:
            pgNumType.set(qn("w:start"), str(pg_start))
        pgMar = sectPr.find(qn("w:pgMar"))
        if pgMar is not None:
            pgMar.addnext(pgNumType)
        else:
            sectPr.append(pgNumType)

    header = section.header
    header.is_linked_to_previous = False
    for p in list(header.paragraphs):
        p._element.getparent().remove(p._element)
    hp = header.add_paragraph()
    if show_header:
        style_paragraph(hp, align="right", line_spacing=1.0, before_pt=0, after_pt=4)
        add_run(hp, REPORT_HEADER_TITLE, font="Times New Roman", size_pt=10.5, bold=False, color=COLOR_BLACK)
    else:
        style_paragraph(hp, align="left", line_spacing=1.0)

    footer = section.footer
    footer.is_linked_to_previous = False
    for p in list(footer.paragraphs):
        p._element.getparent().remove(p._element)
    fp = footer.add_paragraph()
    if show_footer:
        pPr = fp._p.get_or_add_pPr()
        pBdr = parse_xml(
            f'<w:pBdr {nsdecls("w")}>'
            f'<w:top w:val="thickThinSmallGap" w:sz="18" w:space="6" w:color="{COLOR_MAROON}"/>'
            f'</w:pBdr>'
        )
        pPr.append(pBdr)
        fp.paragraph_format.tab_stops.add_tab_stop(Inches((USABLE_W_DXA / 2.0) / 1440.0), WD_TAB_ALIGNMENT.CENTER)
        fp.paragraph_format.tab_stops.add_tab_stop(Inches(USABLE_W_DXA / 1440.0), WD_TAB_ALIGNMENT.RIGHT)
        style_paragraph(fp, align="left", line_spacing=1.0, before_pt=4, after_pt=0)

        if include_asac_footer:
            add_run(fp, "Dept. of CSE\tASAC\t", font="Times New Roman", size_pt=12, color=COLOR_BLACK)
        else:
            add_run(fp, "\t\t", font="Times New Roman", size_pt=12, color=COLOR_BLACK)

        if pg_fmt == "decimal":
            add_run(fp, "Page ", font="Times New Roman", size_pt=12, color=COLOR_BLACK)

        fld = OxmlElement("w:fldSimple")
        fld.set(qn("w:instr"), "PAGE")
        r_f = OxmlElement("w:r")
        rPr_f = OxmlElement("w:rPr")
        set_rfonts(rPr_f, "Times New Roman")
        c_f = OxmlElement("w:color"); c_f.set(qn("w:val"), COLOR_BLACK); rPr_f.append(c_f)
        sz_f = OxmlElement("w:sz"); sz_f.set(qn("w:val"), "24"); rPr_f.append(sz_f)
        szCs_f = OxmlElement("w:szCs"); szCs_f.set(qn("w:val"), "24"); rPr_f.append(szCs_f)
        _sort_xml_children(rPr_f, RPR_ORDER)
        r_f.append(rPr_f)
        t_f = OxmlElement("w:t"); t_f.text = "1"; r_f.append(t_f)
        fld.append(r_f)
        fp._p.append(fld)
    else:
        style_paragraph(fp, align="left", line_spacing=1.0)


def ensure_bullet_numbering(doc):
    try:
        numbering_part = doc.part.numbering_part
    except Exception:
        tp = doc.add_paragraph(style="List Bullet")
        tp._element.getparent().remove(tp._element)
        numbering_part = doc.part.numbering_part

    root = numbering_part.element
    abs_ids = [int(a.get(qn("w:abstractNumId"))) for a in root.findall(qn("w:abstractNum"))]
    new_abs_id = (max(abs_ids) + 1) if abs_ids else 10
    num_ids = [int(n.get(qn("w:numId"))) for n in root.findall(qn("w:num"))]
    new_num_id = (max(num_ids) + 1) if num_ids else 10

    abs_xml = f'''<w:abstractNum {nsdecls("w")} w:abstractNumId="{new_abs_id}">
      <w:multiLevelType w:val="hybridMultilevel"/>
      <w:lvl w:ilvl="0">
        <w:start w:val="1"/>
        <w:numFmt w:val="bullet"/>
        <w:lvlText w:val="&#x2022;"/>
        <w:lvlJc w:val="left"/>
        <w:pPr><w:ind w:left="540" w:hanging="270"/></w:pPr>
        <w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:hint="default"/></w:rPr>
      </w:lvl>
    </w:abstractNum>'''
    num_xml = f'''<w:num {nsdecls("w")} w:numId="{new_num_id}">
      <w:abstractNumId w:val="{new_abs_id}"/>
    </w:num>'''

    first_num = root.find(qn("w:num"))
    if first_num is not None:
        first_num.addprevious(parse_xml(abs_xml))
    else:
        root.append(parse_xml(abs_xml))
    root.append(parse_xml(num_xml))
    return new_num_id


def apply_bullet_numPr(p, num_id, ilvl=0):
    pPr = p._p.get_or_add_pPr()
    numPr = parse_xml(
        f'<w:numPr {nsdecls("w")}>'
        f'<w:ilvl w:val="{ilvl}"/>'
        f'<w:numId w:val="{num_id}"/>'
        f'</w:numPr>'
    )
    pPr.append(numPr)
    _sort_xml_children(pPr, PPR_ORDER)


# ---------------------------------------------------------------------------
# Pandoc Batch OMML Equation Compiler & Smart Inline Math Renderer
# ---------------------------------------------------------------------------
SIMPLE_GREEK_SYM = {
    r"\alpha": "α", r"\beta": "β", r"\gamma": "γ", r"\delta": "δ",
    r"\epsilon": "ε", r"\theta": "θ", r"\kappa": "κ", r"\lambda": "λ",
    r"\mu": "μ", r"\pi": "π", r"\rho": "ρ", r"\sigma": "σ",
    r"\tau": "τ", r"\phi": "φ", r"\Omega": "Ω",
    r"\le": "≤", r"\ge": "≥", r"\pm": "±", r"\times": "×",
    r"\cdot": "·", r"\approx": "≈", r"\circ": "°",
    r"\sim": "~",
}


def is_complex_math(latex: str) -> bool:
    complex_tokens = (
        r"\frac", r"\iint", r"\sum", r"\sqrt", r"\in", r"\implies",
        r"\mathbb", r"\mathbf", r"\mathcal", r"\nabla", r"\hat",
        r"\tilde", r"\arccos", r"\arctan", r"\arg", r"\min", r"\max",
        r"\left", r"\right", r"\mid", r"\begin", r"\times"
    )
    return any(tok in latex for tok in complex_tokens)


def compile_omml_cache(chapter_files):
    formulas = []
    seen = set()

    for fpath in chapter_files:
        with open(fpath, "r", encoding="utf-8") as f:
            txt = f.read()
        for m in re.finditer(r"\$\$(.*?)\$\$", txt, re.S):
            expr = m.group(1).strip()
            key = ("D", expr)
            if key not in seen:
                seen.add(key); formulas.append(key)
        txt_no_disp = re.sub(r"\$\$.*?\$\$", "", txt, flags=re.S)
        for m in re.finditer(r"\$([^$\n]+?)\$", txt_no_disp):
            expr = m.group(1).strip()
            if is_complex_math(expr):
                key = ("I", expr)
                if key not in seen:
                    seen.add(key); formulas.append(key)

    if not formulas:
        return {}

    with tempfile.TemporaryDirectory() as tmpdir:
        md_lines = []
        for idx, (kind, expr) in enumerate(formulas):
            md_lines.append(f"TAGSTART{idx}TAGEND")
            md_lines.append(f"\n$$\n{expr}\n$$\n" if kind == "D" else f"\n${expr}$\n")
        md_path = os.path.join(tmpdir, "eqs.md")
        docx_path = os.path.join(tmpdir, "eqs.docx")
        with open(md_path, "w", encoding="utf-8") as fp:
            fp.write("\n\n".join(md_lines))
        subprocess.run(["pandoc", md_path, "-f", "markdown+tex_math_dollars", "-t", "docx", "-o", docx_path],
                       check=True)

        with zipfile.ZipFile(docx_path, "r") as zf:
            doc_xml = etree.fromstring(zf.read("word/document.xml"))

        body = doc_xml.find(f"{{{W_NS}}}body")
        cache = {}
        current_idx = None
        for el in list(body):
            txt_content = "".join(el.itertext())
            m_tag = re.search(r"TAGSTART(\d+)TAGEND", txt_content)
            if m_tag:
                current_idx = int(m_tag.group(1))
                continue
            if current_idx is not None:
                math_el = el.find(f".//{{{M_NS}}}oMathPara")
                if math_el is None:
                    math_el = el.find(f".//{{{M_NS}}}oMath")
                if math_el is not None:
                    cache[formulas[current_idx]] = copy.deepcopy(math_el)
                    current_idx = None

    print(f"Pandoc OMML batch compiled {len(cache)}/{len(formulas)} native Word equations cleanly.")
    return cache


def emit_styled_math_text(p, seg: str, size_pt, base_bold, color, vert=None):
    for ch_group in re.findall(r"[A-Za-z]+|[^A-Za-z]+", seg):
        if ch_group.isalpha():
            add_run(p, ch_group, size_pt=size_pt, bold=base_bold, italic=(vert is None or len(ch_group) <= 2),
                    color=color, vert=vert)
        else:
            add_run(p, ch_group, size_pt=size_pt, bold=base_bold, italic=False, color=color, vert=vert)


def emit_simple_math_runs(p, latex: str, size_pt=12, base_bold=False, color=COLOR_BLACK):
    def _emit_inner_group(text_seg: str, vert=None):
        sub_parts = re.split(r"(\\text\{[^}]*\})", text_seg)
        for sp in sub_parts:
            if not sp:
                continue
            if sp.startswith(r"\text{") and sp.endswith("}"):
                add_run(p, sp[6:-1], size_pt=size_pt, bold=base_bold, italic=False, color=color, vert=vert)
            else:
                emit_styled_math_text(p, sp, size_pt, base_bold, color, vert=vert)

    tok_s = latex.strip().replace(r"\%", "%").replace(r"\,", " ").replace(r"\;", " ").replace(r"\!", "")
    # Replace Greek/symbol commands outside \text{...} without splitting nested braces
    out_chunks = []
    for seg in re.split(r"(\\text\{[^}]*\})", tok_s):
        if seg.startswith(r"\text{") and seg.endswith("}"):
            out_chunks.append(seg)
        else:
            for k in sorted(SIMPLE_GREEK_SYM.keys(), key=len, reverse=True):
                seg = re.sub(re.escape(k) + r"(?![A-Za-z])", SIMPLE_GREEK_SYM[k], seg)
            out_chunks.append(seg)
    tok_s = "".join(out_chunks)

    pos = 0
    pattern = re.compile(
        r"(\\text\{[^}]*\}|\^\{(?:[^{}]|\{[^}]*\})+\}|_\{(?:[^{}]|\{[^}]*\})+\}|\^[A-Za-z0-9°\*\-]+|_[A-Za-z0-9]+)"
    )
    for m in pattern.finditer(tok_s):
        if m.start() > pos:
            _emit_inner_group(tok_s[pos:m.start()], vert=None)
        sub = m.group(0)
        if sub.startswith(r"\text{") and sub.endswith("}"):
            add_run(p, sub[6:-1], size_pt=size_pt, bold=base_bold, italic=False, color=color, vert=None)
        else:
            is_sup = sub.startswith("^")
            inner = sub[1:]
            if inner.startswith("{") and inner.endswith("}"):
                inner = inner[1:-1]
            if inner == "°" and is_sup:
                add_run(p, "°", size_pt=size_pt, bold=base_bold, color=color)
            else:
                _emit_inner_group(inner, vert=("superscript" if is_sup else "subscript"))
        pos = m.end()
    if pos < len(tok_s):
        _emit_inner_group(tok_s[pos:], vert=None)


def append_rich_text(p, text: str, omml_cache: dict, size_pt=12, base_bold=False,
                     base_italic=False, color=COLOR_BLACK):
    if not text:
        return
    token_re = re.compile(
        r"(\$\$.*?\$\$|"
        r"\$[^$\n]+?\$|"
        r"\[[^\]]+\]\([^)]+\)|"
        r"`[^`]+`|"
        r"\*\*\*[^*]+\*\*\*|"
        r"\*\*[^*]+\*\*|"
        r"\*[^*]+\*)"
    )
    pos = 0
    for m in token_re.finditer(text):
        if m.start() > pos:
            plain = text[pos:m.start()].replace(r"\%", "%").replace("&nbsp;", " ").replace("&amp;", "&")
            add_run(p, plain, size_pt=size_pt, bold=base_bold, italic=base_italic, color=color)
        tok = m.group(0)
        if tok.startswith("$$") and tok.endswith("$$"):
            expr = tok[2:-2].strip()
            om = omml_cache.get(("D", expr))
            if om is not None:
                p._p.append(copy.deepcopy(om))
            else:
                emit_simple_math_runs(p, expr, size_pt=size_pt, base_bold=base_bold, color=color)
        elif tok.startswith("$") and tok.endswith("$"):
            expr = tok[1:-1].strip()
            if is_complex_math(expr) and ("I", expr) in omml_cache:
                p._p.append(copy.deepcopy(omml_cache[("I", expr)]))
            else:
                emit_simple_math_runs(p, expr, size_pt=size_pt, base_bold=base_bold, color=color)
        elif tok.startswith("[") and "](" in tok and tok.endswith(")"):
            label, url = tok[1:-1].split("](", 1)
            add_hyperlink(p, label, url, size_pt=size_pt, color=COLOR_LINK_BLUE)
        elif tok.startswith("`") and tok.endswith("`"):
            add_run(p, tok[1:-1], font="Courier New", size_pt=max(9.0, size_pt - 1.5),
                    bold=base_bold, color=color)
        elif tok.startswith("***") and tok.endswith("***"):
            append_rich_text(p, tok[3:-3], omml_cache, size_pt=size_pt, base_bold=True, base_italic=True, color=color)
        elif tok.startswith("**") and tok.endswith("**"):
            append_rich_text(p, tok[2:-2], omml_cache, size_pt=size_pt, base_bold=True, base_italic=base_italic, color=color)
        elif tok.startswith("*") and tok.endswith("*"):
            append_rich_text(p, tok[1:-1], omml_cache, size_pt=size_pt, base_bold=base_bold, base_italic=True, color=color)
        pos = m.end()

    if pos < len(text):
        tail = text[pos:].replace(r"\%", "%").replace("&nbsp;", " ").replace("&amp;", "&")
        add_run(p, tail, size_pt=size_pt, bold=base_bold, italic=base_italic, color=color)


# ---------------------------------------------------------------------------
# Front Matter Section Builders (Exact 1-page fits verified!)
# ---------------------------------------------------------------------------
def build_prelim_unnumbered_pages(doc, omml_cache):
    """Build Section 1 (Pages 1-4): Cover, Bonafide Certificate, Declaration, Acknowledgement."""
    setup_section_geometry(doc.sections[0], pg_fmt=None, show_header=False, show_footer=False)

    # =================== PAGE 1: COVER PAGE (Fits cleanly on Page 1!) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.4, before_pt=0, after_pt=8)
    add_run(p, "MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION",
            size_pt=17.5, bold=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.35, before_pt=2, after_pt=6)
    add_run(p, "A PROJECT REPORT ON\nE1CSA313 / E1ITA306 – DESIGN PROJECT – I / II", size_pt=14, bold=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.1, before_pt=2, after_pt=2)
    add_run(p, "Submitted by", size_pt=14, italic=True)

    cand_tbl = doc.add_table(rows=4, cols=2)
    set_table_borders(cand_tbl, borderless=True)
    cands = [
        ("HARSHAVARDHAN BK", "(2411021061475)"),
        ("PRAVEEN KUMAR G", "(2411021061449)"),
        ("VIKAS JADHAV", "(2411021061485)"),
        ("KUSHAL R", "(2411021061474)"),
    ]
    for r_i, (nm, reg) in enumerate(cands):
        c0, c1 = cand_tbl.rows[r_i].cells
        set_cell_margins(c0, top=10, bottom=10, left=800, right=50)
        set_cell_margins(c1, top=10, bottom=10, left=50, right=400)
        p0 = c0.paragraphs[0]; style_paragraph(p0, align="left", line_spacing=1.1); add_run(p0, nm, size_pt=14, bold=True)
        p1 = c1.paragraphs[0]; style_paragraph(p1, align="left", line_spacing=1.1); add_run(p1, reg, size_pt=14, bold=True)
    enforce_table_dxa_widths(cand_tbl, [int(USABLE_W_DXA * 0.56), int(USABLE_W_DXA * 0.44)])

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.35, before_pt=6, after_pt=4)
    add_run(p, "in partial fulfillment for the award of the degree of", size_pt=14, italic=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.1, before_pt=0, after_pt=2)
    add_run(p, "BACHELOR OF TECHNOLOGY", size_pt=16, bold=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.1, before_pt=0, after_pt=2)
    add_run(p, "IN", size_pt=14, bold=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.1, before_pt=0, after_pt=6)
    add_run(p, "COMPUTER SCIENCE AND ENGINEERING", size_pt=14, bold=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.15, before_pt=2, after_pt=4)
    add_run(p, "Under the Supervision of\n", size_pt=14, italic=True)
    add_run(p, "Dr. M. SELVAM\n", size_pt=14, bold=True)
    add_run(p, "SUPERVISOR\n", size_pt=12, bold=True)
    add_run(p, "Professor, Department of Computer Science and Engineering", size_pt=12)

    if os.path.exists(CREST_LOGO):
        p = doc.add_paragraph()
        style_paragraph(p, align="center", line_spacing=1.0, before_pt=2, after_pt=4)
        p.add_run().add_picture(CREST_LOGO, width=Inches(1.22))

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.25, before_pt=2, after_pt=0)
    add_run(p, "Department of Computer Science and Engineering\n", size_pt=13)
    add_run(p, "ALLIANCE SCHOOL OF ADVANCED COMPUTING\n", size_pt=14, bold=True)
    add_run(p, "ALLIANCE UNIVERSITY: BANGALORE – 562106\n", size_pt=16, bold=True)
    add_run(p, "MAY 2026", size_pt=14, bold=True)

    # =================== PAGE 2: BONAFIDE CERTIFICATE (Strict Sec 3.2: 14pt Double, 1 Page) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.15, before_pt=0, after_pt=4, page_break_before=True)
    add_run(p, "Department of Computer Science and Engineering\n", size_pt=13, bold=True)
    add_run(p, "Alliance School of Advanced Computing\n", size_pt=13, bold=True)
    add_run(p, "Alliance University\n", size_pt=13, bold=True)
    add_run(p, "Chikkahagade Cross, Chandapura-Anekal Main Road, Bangalore – 562106", size_pt=11)

    if os.path.exists(CREST_LOGO):
        p = doc.add_paragraph()
        style_paragraph(p, align="center", line_spacing=1.0, before_pt=2, after_pt=4)
        p.add_run().add_picture(CREST_LOGO, width=Inches(1.15))

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.1, before_pt=2, after_pt=6)
    add_run(p, "BONAFIDE CERTIFICATE", size_pt=14, bold=True, underline=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="both", line_spacing=2.0, before_pt=0, after_pt=8)
    add_run(p, "This is to certify that the Design Project – I / II work entitled ", size_pt=14)
    add_run(p, "“MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION”",
            size_pt=14, bold=True)
    add_run(p, " is the bonafide work done by Mr. ", size_pt=14)
    add_run(p, "HARSHAVARDHAN BK (2411021061475), Mr. PRAVEEN KUMAR G (2411021061449), Mr. VIKAS JADHAV (2411021061485), and Mr. KUSHAL R (2411021061474)",
            size_pt=14, bold=True)
    add_run(p, ", submitted in partial fulfillment of the requirements for the Award of the Degree of Bachelor of Technology in Computer Science and Engineering during the academic year 2024–2028.",
            size_pt=14)

    sig_tbl = doc.add_table(rows=1, cols=2)
    set_table_borders(sig_tbl, borderless=True)
    sc0, sc1 = sig_tbl.rows[0].cells
    set_cell_margins(sc0, top=20, bottom=20, left=20, right=20)
    set_cell_margins(sc1, top=20, bottom=20, left=20, right=20)

    sp0 = sc0.paragraphs[0]
    style_paragraph(sp0, align="left", line_spacing=1.15)
    add_run(sp0, "_____________________________\n", size_pt=11)
    add_run(sp0, "Dr. M. SELVAM\n", size_pt=12, bold=True)
    add_run(sp0, "SUPERVISOR\n", size_pt=12, bold=True)
    add_run(sp0, "Professor, Dept. of CSE", size_pt=10.5)

    sp1 = sc1.paragraphs[0]
    style_paragraph(sp1, align="right", line_spacing=1.15)
    add_run(sp1, "_____________________________\n", size_pt=11)
    add_run(sp1, "Dr. RAMALAKSHMI K\n", size_pt=12, bold=True)
    add_run(sp1, "HEAD OF THE DEPARTMENT\n", size_pt=12, bold=True)
    add_run(sp1, "Dept. of CSE", size_pt=10.5)
    enforce_table_dxa_widths(sig_tbl, [int(USABLE_W_DXA * 0.5), int(USABLE_W_DXA * 0.5)])

    p = doc.add_paragraph()
    style_paragraph(p, align="left", line_spacing=1.35, before_pt=10, after_pt=0)
    add_run(p, "External Examiners:\n", size_pt=11.5, bold=True)
    add_run(p, "1. Name: _________________________   Signature: ___________________\n", size_pt=11.5)
    add_run(p, "2. Name: _________________________   Signature: ___________________", size_pt=11.5)

    # =================== PAGE 3: DECLARATION (Specimen p. 8) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.0, before_pt=0, after_pt=14, page_break_before=True)
    if os.path.exists(BANNER_LOGO):
        p.add_run().add_picture(BANNER_LOGO, width=Inches(5.35))

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.2, before_pt=6, after_pt=14)
    add_run(p, "Declaration", size_pt=15, bold=True, underline=True)

    p = doc.add_paragraph()
    style_paragraph(p, align="both", line_spacing=1.5, before_pt=0, after_pt=10)
    add_run(p, "This is to declare that the report titled ", size_pt=12)
    add_run(p, "“MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION”",
            size_pt=12, bold=True)
    add_run(p, " has been made for the partial fulfillment of the Degree of Bachelor of Technology in Computer Science and Engineering, under the Supervision of ", size_pt=12)
    add_run(p, "Dr. M. Selvam", size_pt=12, bold=True)
    add_run(p, ", Professor, Department of Computer Science and Engineering.", size_pt=12)

    p = doc.add_paragraph()
    style_paragraph(p, align="both", line_spacing=1.5, before_pt=0, after_pt=18)
    add_run(p, "We confirm that this report truly represents our work undertaken as a part of our project work. This work is not a replication of work done previously by any other person. We also confirm that the contents of the report and the views contained therein have been discussed and deliberated with the faculty guide.",
            size_pt=12)

    decl_tbl = doc.add_table(rows=5, cols=3)
    set_table_borders(decl_tbl, border_color=COLOR_BLACK, sz="4")
    for ci, htxt in enumerate(["NAME", "REG. NO", "SIGNATURE"]):
        cell = decl_tbl.rows[0].cells[ci]
        set_cell_margins(cell, top=80, bottom=80, left=100, right=100)
        hp = cell.paragraphs[0]; style_paragraph(hp, align="center", line_spacing=1.15); add_run(hp, htxt, size_pt=12, bold=True)
    for ri, (nm, reg) in enumerate(cands, 1):
        row_cells = decl_tbl.rows[ri].cells
        for c in row_cells:
            set_cell_margins(c, top=100, bottom=100, left=100, right=100)
        p0 = row_cells[0].paragraphs[0]; style_paragraph(p0, align="left", line_spacing=1.15); add_run(p0, nm, size_pt=11.5)
        p1 = row_cells[1].paragraphs[0]; style_paragraph(p1, align="center", line_spacing=1.15); add_run(p1, reg.strip("()"), size_pt=11.5)
        p2 = row_cells[2].paragraphs[0]; style_paragraph(p2, align="center", line_spacing=1.15); add_run(p2, "", size_pt=11.5)
    enforce_table_dxa_widths(decl_tbl, [int(USABLE_W_DXA * 0.44), int(USABLE_W_DXA * 0.28), int(USABLE_W_DXA * 0.28)])

    p = doc.add_paragraph()
    style_paragraph(p, align="left", line_spacing=1.4, before_pt=20, after_pt=0)
    add_run(p, "Place: ", size_pt=12, bold=True); add_run(p, "Bangalore\n", size_pt=12)
    add_run(p, "Date: ", size_pt=12, bold=True); add_run(p, "May 15, 2026", size_pt=12)

    # =================== PAGE 4: ACKNOWLEDGEMENT (Specimen p. 9) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.0, before_pt=0, after_pt=10, page_break_before=True)
    if os.path.exists(BANNER_LOGO):
        p.add_run().add_picture(BANNER_LOGO, width=Inches(5.35))

    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.15, before_pt=4, after_pt=10)
    add_run(p, "ACKNOWLEDGEMENT", size_pt=14, bold=True, underline=True)

    ack_paras = [
        "The satisfaction and technical accomplishment that accompany the successful completion of the task would remain incomplete without the mention of the people who made it possible, whose constant guidance and encouragement crown all our efforts with success.",
        "We are deeply thankful to our Guide and Chief Coordinator, Dr. M. Selvam, Professor, and Project Coordinators Dr. Asha Kurian, Dr. Rajasekar R, and Dr. Durgadevi P, Department of Computer Science and Engineering, for their sustained inspiring guidance, incisive technical counsel, and cooperation throughout this project.",
        "We record our sincere gratitude to Dr. Ramalakshmi K, Head of the Department of Computer Science and Engineering, Dr. Oswalt Manoj S, Dr. Shekhar R, and Dr. Vullikant Vivek, Deputy Director, for providing computational laboratory infrastructure and institutional encouragement across every milestone.",
        "We avail this opportunity to express our heartfelt thanks to the Management of Alliance University, for providing world-class infrastructure, congenial academic atmosphere, and unwavering institutional support.",
        "We express our deep sense of gratitude to the teaching and non-teaching staff of the Department of Computer Science and Engineering who stood with us throughout the experimental trials and system validation.",
        "Lastly, we place our highest regards to our parents, family members, and peers whose patience, support, and encouragement made the completion of this design project possible."
    ]
    for ap_txt in ack_paras:
        p = doc.add_paragraph()
        style_paragraph(p, align="both", line_spacing=1.35, before_pt=0, after_pt=6)
        add_run(p, ap_txt, size_pt=12)

    p = doc.add_paragraph()
    style_paragraph(p, align="right", line_spacing=1.35, before_pt=8, after_pt=0)
    add_run(p, "HARSHAVARDHAN BK\nPRAVEEN KUMAR G\nVIKAS JADHAV\nKUSHAL R", size_pt=12, bold=True)


def build_roman_prelims(doc, omml_cache, page_map):
    """Build Section 2 (Pages v-x): Abstract (14pt Double, 1p), TOC (2pp), LOT (1p), LOF (1p), Symbols (1p)."""
    sec2 = doc.add_section(WD_SECTION.NEW_PAGE)
    setup_section_geometry(sec2, pg_fmt="lowerRoman", pg_start=5,
                           show_header=False, show_footer=True, include_asac_footer=True)

    # =================== PAGE v: ABSTRACT (Strict Sec. 3.3: 14pt, Double spacing, 1 Page) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.15, before_pt=0, after_pt=8)
    add_run(p, "ABSTRACT", size_pt=15, bold=True, underline=True)

    with open("report/chapters/00_front_matter.md", "r", encoding="utf-8") as f:
        fm_txt = f.read()

    abs_match = re.search(r"## ABSTRACT\s+(.*?)\s+<div style=\"page-break-after: always;\"></div>", fm_txt, re.S)
    if abs_match:
        abs_blocks = [b.strip() for b in abs_match.group(1).split("\n\n") if b.strip()]
        for b in abs_blocks:
            if b.startswith("**Keywords:**"):
                p = doc.add_paragraph()
                style_paragraph(p, align="both", line_spacing=1.25, before_pt=4, after_pt=0)
                append_rich_text(p, b, omml_cache, size_pt=12)
            else:
                p = doc.add_paragraph()
                style_paragraph(p, align="both", line_spacing=2.0, before_pt=0, after_pt=4)
                append_rich_text(p, b, omml_cache, size_pt=14)

    # =================== PAGES vi-vii: TABLE OF CONTENTS (2 Pages, Appendix 3 Specimen) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.0, before_pt=0, after_pt=0, page_break_before=True)

    toc_entries = parse_toc_from_front_matter(fm_txt, page_map)
    toc_tbl = doc.add_table(rows=2 + len(toc_entries), cols=3)
    set_table_borders(toc_tbl, border_color=COLOR_BLACK, sz="4")
    col_w = [1200, USABLE_W_DXA - 2300, 1100]

    cell_top = toc_tbl.rows[0].cells[0].merge(toc_tbl.rows[0].cells[2])
    set_cell_margins(cell_top, top=35, bottom=35, left=70, right=70)
    pt0 = cell_top.paragraphs[0]
    style_paragraph(pt0, align="center", line_spacing=1.15)
    add_run(pt0, "TABLE OF CONTENTS", size_pt=12, bold=True)
    set_repeat_header_row(toc_tbl.rows[0])

    for ci, lbl, al in [(0, "CHAPTER NO.", "center"), (1, "TITLE", "left"), (2, "PAGE NO.", "center")]:
        c = toc_tbl.rows[1].cells[ci]
        set_cell_margins(c, top=30, bottom=30, left=70, right=70)
        pc = c.paragraphs[0]; style_paragraph(pc, align=al, line_spacing=1.15); add_run(pc, lbl, size_pt=10.5, bold=True)
    set_repeat_header_row(toc_tbl.rows[1])

    for r_i, (ch_no, title, pg_str, is_bold) in enumerate(toc_entries, start=2):
        row = toc_tbl.rows[r_i]
        for ci, val, al in [(0, ch_no, "center"), (1, title, "left"), (2, pg_str, "center")]:
            c = row.cells[ci]
            set_cell_margins(c, top=16, bottom=16, left=70, right=70)
            pc = c.paragraphs[0]
            style_paragraph(pc, align=al, line_spacing=1.15)
            add_run(pc, val, size_pt=10.0, bold=is_bold)

    enforce_table_dxa_widths(toc_tbl, col_w)

    # =================== LIST OF TABLES (1 Page) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.15, before_pt=0, after_pt=6, page_break_before=True)
    add_run(p, "LIST OF TABLES", size_pt=14, bold=True)

    lot_rows = parse_lot_from_front_matter(fm_txt, page_map)
    render_simple_bordered_table(
        doc,
        headers=["Table No.", "Caption", "Page No."],
        rows=lot_rows,
        col_widths=[1150, USABLE_W_DXA - 2200, 1050],
        col_aligns=["center", "left", "center"],
        font_pt=10.0,
        line_spacing=1.15,
        cell_pad=(22, 22, 65, 65),
        omml_cache=omml_cache,
    )

    # =================== LIST OF FIGURES (1 Page) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.15, before_pt=0, after_pt=6, page_break_before=True)
    add_run(p, "LIST OF FIGURES", size_pt=14, bold=True)

    lof_rows = parse_lof_from_front_matter(fm_txt, page_map)
    render_simple_bordered_table(
        doc,
        headers=["Figure No.", "Caption", "Page No."],
        rows=lof_rows,
        col_widths=[1150, USABLE_W_DXA - 2200, 1050],
        col_aligns=["center", "left", "center"],
        font_pt=10.5,
        line_spacing=1.25,
        cell_pad=(40, 40, 70, 70),
        omml_cache=omml_cache,
    )

    # =================== LIST OF SYMBOLS (1 Page) ===================
    p = doc.add_paragraph()
    style_paragraph(p, align="center", line_spacing=1.15, before_pt=0, after_pt=6, page_break_before=True)
    add_run(p, "LIST OF SYMBOLS, ABBREVIATIONS AND NOMENCLATURE", size_pt=13, bold=True)

    los_headers, los_rows = parse_los_from_front_matter(fm_txt)
    render_simple_bordered_table(
        doc,
        headers=los_headers,
        rows=los_rows,
        col_widths=[900, 2550, 950, 1050, USABLE_W_DXA - 5450],
        col_aligns=["center", "left", "center", "center", "left"],
        font_pt=9.5,
        line_spacing=1.15,
        cell_pad=(24, 24, 50, 50),
        omml_cache=omml_cache,
    )


def parse_toc_from_front_matter(fm_txt: str, page_map: dict):
    rows = []
    in_toc = False
    for line in fm_txt.splitlines():
        st = line.strip()
        if st == "## TABLE OF CONTENTS":
            in_toc = True
            continue
        if in_toc and st == "## LIST OF TABLES":
            break
        if in_toc and st.startswith("|"):
            if re.match(r"^\|[\s\-:]+(\|[\s\-:]+)+\|$", st) or "Chapter No." in st:
                continue
            cells = [c.strip() for c in st.split("|")[1:-1]]
            if len(cells) == 3:
                ch_raw = cells[0].replace("**", "").strip()
                t_raw = cells[1].replace("**", "").strip()
                p_fallback = cells[2].replace("**", "").strip()
                is_bold = ("**" in cells[0]) or ("**" in cells[1])
                pg_val = lookup_toc_page(ch_raw, t_raw, page_map, p_fallback)
                rows.append((ch_raw, t_raw, pg_val, is_bold))
    return rows


def lookup_toc_page(ch_no: str, title: str, page_map: dict, fallback: str) -> str:
    if not page_map:
        return fallback
    t_up = title.upper()
    if t_up == "DECLARATION": return "iii"
    if t_up == "ACKNOWLEDGEMENT": return "iv"
    if t_up == "ABSTRACT": return page_map.get("SPECIAL:ABSTRACT", fallback)
    if t_up == "LIST OF TABLES": return page_map.get("SPECIAL:LIST OF TABLES", fallback)
    if t_up == "LIST OF FIGURES": return page_map.get("SPECIAL:LIST OF FIGURES", fallback)
    if "LIST OF SYMBOLS" in t_up: return page_map.get("SPECIAL:LIST OF SYMBOLS", fallback)
    if ch_no.isdigit() and f"CHAPTER:{ch_no}" in page_map:
        return page_map[f"CHAPTER:{ch_no}"]
    m_sec = re.match(r"^(\d+\.\d+)\s+", title)
    if m_sec and f"SEC:{m_sec.group(1)}" in page_map:
        return page_map[f"SEC:{m_sec.group(1)}"]
    if t_up == "REFERENCES" and "SPECIAL:REFERENCES" in page_map:
        return page_map["SPECIAL:REFERENCES"]
    for n in ("1", "2", "3"):
        if t_up.startswith(f"APPENDIX {n}") and f"APPENDIX:{n}" in page_map:
            return page_map[f"APPENDIX:{n}"]
    return fallback


def parse_lot_from_front_matter(fm_txt: str, page_map: dict):
    rows = []
    sec = fm_txt.split("## LIST OF TABLES")[1].split("## LIST OF FIGURES")[0]
    for line in sec.splitlines():
        st = line.strip()
        if st.startswith("|") and "Table No." not in st and not re.match(r"^\|[\s\-:]+\|", st):
            cells = [c.strip() for c in st.split("|")[1:-1]]
            if len(cells) == 3:
                tno = cells[0].strip()
                pg = page_map.get(f"TABLE:{tno}", cells[2].strip()) if page_map else cells[2].strip()
                rows.append([tno, cells[1].strip(), pg])
    return rows


def parse_lof_from_front_matter(fm_txt: str, page_map: dict):
    rows = []
    sec = fm_txt.split("## LIST OF FIGURES")[1].split("## LIST OF SYMBOLS")[0]
    for line in sec.splitlines():
        st = line.strip()
        if st.startswith("|") and "Figure No." not in st and not re.match(r"^\|[\s\-:]+\|", st):
            cells = [c.strip() for c in st.split("|")[1:-1]]
            if len(cells) == 3:
                fno = cells[0].strip()
                pg = page_map.get(f"FIGURE:{fno}", cells[2].strip()) if page_map else cells[2].strip()
                rows.append([fno, cells[1].strip(), pg])
    return rows


def parse_los_from_front_matter(fm_txt: str):
    headers, rows = [], []
    sec = fm_txt.split("## LIST OF SYMBOLS, ABBREVIATIONS AND NOMENCLATURE")[1]
    for line in sec.splitlines():
        st = line.strip()
        if st.startswith("|") and not re.match(r"^\|[\s\-:]+\|", st):
            cells = [c.strip() for c in st.split("|")[1:-1]]
            if not headers: headers = cells
            else: rows.append(cells)
    return headers, rows


def render_simple_bordered_table(doc, headers, rows, col_widths, col_aligns, font_pt=10,
                                 line_spacing=1.15, cell_pad=(32, 32, 65, 65),
                                 omml_cache=None, template_blue=False):
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    set_table_borders(tbl, border_color=COLOR_BLACK, sz="4")
    omml_cache = omml_cache or {}
    pt, pb, pl, pr = cell_pad

    hrow = tbl.rows[0]
    set_repeat_header_row(hrow)
    for ci, htxt in enumerate(headers):
        c = hrow.cells[ci]
        set_cell_margins(c, top=pt + 10, bottom=pb + 10, left=pl, right=pr)
        c.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        if template_blue:
            set_cell_shading(c, COLOR_TBL_HDR)
        p = c.paragraphs[0]
        style_paragraph(p, align="center", line_spacing=1.1)
        append_rich_text(p, htxt.replace("**", ""), omml_cache, size_pt=font_pt, base_bold=True, color=COLOR_BLACK)

    for ri, rdata in enumerate(rows, start=1):
        row = tbl.rows[ri]
        for ci, val in enumerate(rdata):
            c = row.cells[ci]
            set_cell_margins(c, top=pt, bottom=pb, left=pl, right=pr)
            c.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            if template_blue:
                set_cell_shading(c, COLOR_TBL_ALT1 if ri % 2 == 1 else COLOR_TBL_ALT2)
            p = c.paragraphs[0]
            al = col_aligns[ci] if ci < len(col_aligns) else "left"
            style_paragraph(p, align=al, line_spacing=line_spacing)
            append_rich_text(p, val, omml_cache, size_pt=font_pt, color=COLOR_BLACK)

    enforce_table_dxa_widths(tbl, col_widths)
    return tbl


# ---------------------------------------------------------------------------
# Body Chapter & Back Matter Renderer
# ---------------------------------------------------------------------------
def compute_smart_col_widths(col_count: int, table_rows: list) -> list[int]:
    if col_count == 7:
        weights = [0.07, 0.14, 0.15, 0.19, 0.17, 0.14, 0.14]
    elif col_count == 6:
        weights = [0.18, 0.13, 0.17, 0.17, 0.17, 0.18]
    elif col_count == 9:
        weights = [0.21, 0.16, 0.10, 0.088, 0.088, 0.082, 0.09, 0.084, 0.098]
    elif col_count == 4 and len(table_rows) > 0 and "Topology" in table_rows[0][0]:
        weights = [0.18, 0.31, 0.32, 0.19]
    elif col_count == 8:
        weights = [0.22, 0.13, 0.11, 0.11, 0.11, 0.11, 0.11, 0.10]
    else:
        max_lens = []
        for c in range(col_count):
            mx = max((len(re.sub(r"\*|`|\$[^$]*\$", "", r[c])) for r in table_rows if c < len(r)), default=8)
            max_lens.append(max(6, min(42, mx)))
        tot = sum(max_lens)
        weights = [x / tot for x in max_lens]

    widths = [int(USABLE_W_DXA * w) for w in weights[:-1]]
    widths.append(USABLE_W_DXA - sum(widths))
    return widths


def render_markdown_chapter(doc, filepath, omml_cache, bullet_num_id, is_first_body_chapter=False):
    cf = os.path.basename(filepath)
    with open(filepath, "r", encoding="utf-8") as f:
        content = f.read()

    # Preserve fenced code blocks intact (including blank lines) before blank-line splitting
    code_stash = []
    def _stash_code(m):
        code_stash.append(m.group(0))
        return f"\n\n@@CODEBLOCK_{len(code_stash) - 1}@@\n\n"
    content = re.sub(r"```[^\n]*\n.*?\n```", _stash_code, content, flags=re.S)

    content = re.sub(r"(\n|^)(#{1,4}\s+[^\n]+)", r"\n\n\2\n\n", content)
    content = re.sub(r"(\n|^)(!\[[^\n]+)", r"\n\n\2\n\n", content)
    content = re.sub(r"(\n|^)(<div\s+style=[^>]+>.*?</div>)", r"\n\n\2\n\n", content)
    content = re.sub(r"(\n|^)(<br\s*/?>)", r"\n\n\2\n\n", content)
    content = re.sub(r"(\n|^)(---\s*)(\n|$)", r"\n\n---\n\n", content)
    # Also ensure non-list paragraph immediately followed by list item starts a new block cleanly
    content = re.sub(r"([^\n*\-])\n([*\-]\s+|\d+\.\s+)", r"\1\n\n\2", content)

    raw_blocks = content.split("\n\n")
    need_chapter_page_break = not is_first_body_chapter
    is_references = (cf == "11_references.md")
    is_appendices = (cf == "12_appendices.md")

    def pop_page_break() -> bool:
        nonlocal need_chapter_page_break
        val = need_chapter_page_break
        need_chapter_page_break = False
        return val

    for block in raw_blocks:
        stripped = block.strip()
        if not stripped:
            continue

        if '<div style="page-break-after: always;"></div>' in stripped:
            need_chapter_page_break = True
            continue
        if stripped in ("---", "<br/>", "<br>"):
            continue

        # Code Block (Appendix 3: Template p.15 Single-Spaced Source Code, strict Black on White)
        m_code = re.match(r"^@@CODEBLOCK_(\d+)@@$", stripped)
        if m_code:
            raw_code = code_stash[int(m_code.group(1))]
            inner_lines = raw_code.splitlines()[1:-1]
            for li, cline in enumerate(inner_lines):
                cp = doc.add_paragraph()
                style_paragraph(cp, align="left", line_spacing=1.0,
                                before_pt=(2 if li == 0 else 0),
                                after_pt=(2 if li == len(inner_lines) - 1 else 0),
                                left_indent_in=0.12)
                add_run(cp, cline if cline.strip() else " ", font="Courier New", size_pt=8.2, color=COLOR_BLACK)
            continue

        # Image Block (Figures 1.1, 5.1, 6.1, 6.2, 8.1, 9.1)
        img_match = re.match(r"^!\[(.*?)\]\((.*?)\)$", stripped)
        if img_match:
            img_path = img_match.group(2).strip()
            if os.path.exists(img_path):
                p = doc.add_paragraph()
                style_paragraph(p, align="center", line_spacing=1.0, before_pt=4, after_pt=2, keep_next=True)
                p.add_run().add_picture(img_path, width=Inches(5.35))
            continue

        # Table Block
        if stripped.startswith("|") and stripped.endswith("|"):
            t_rows = []
            col_aligns = []
            for tl in stripped.splitlines():
                tl_str = tl.strip()
                if re.match(r"^\|[\s\-:]+(\|[\s\-:]+)+\|$", tl_str):
                    for seg in tl_str.split("|")[1:-1]:
                        s_g = seg.strip()
                        if s_g.startswith(":") and s_g.endswith(":"): col_aligns.append("center")
                        elif s_g.endswith(":"): col_aligns.append("right")
                        else: col_aligns.append("left")
                    continue
                if tl_str.startswith("|") and tl_str.endswith("|"):
                    t_rows.append([c.strip() for c in tl_str.split("|")[1:-1]])

            if t_rows:
                col_cnt = len(t_rows[0])
                col_w = compute_smart_col_widths(col_cnt, t_rows)
                if not col_aligns or len(col_aligns) != col_cnt:
                    col_aligns = ["left"] * col_cnt

                if is_appendices and col_cnt == 2 and "______" in t_rows[0][0]:
                    tbl = doc.add_table(rows=1, cols=2)
                    set_table_borders(tbl, borderless=True)
                    for ci in range(2):
                        cell = tbl.rows[0].cells[ci]
                        set_cell_margins(cell, top=40, bottom=20, left=40, right=40)
                        cp = cell.paragraphs[0]
                        style_paragraph(cp, align="center", line_spacing=1.15)
                        lines_col = [r[ci].replace("**", "") for r in t_rows]
                        add_run(cp, lines_col[0] + "\n", size_pt=10.5)
                        add_run(cp, lines_col[1] + "\n", size_pt=10.5, bold=True)
                        for extra_l in lines_col[2:]:
                            add_run(cp, extra_l + "\n", size_pt=9.5)
                    enforce_table_dxa_widths(tbl, [USABLE_W_DXA // 2, USABLE_W_DXA - USABLE_W_DXA // 2])
                    continue

                is_t21 = (cf == "02_literature_review.md" and col_cnt == 7)
                tbl_font = 8.0 if col_cnt >= 9 else (8.5 if (is_t21 or col_cnt >= 7) else 9.5)
                pad_lr = 24 if col_cnt >= 9 else 55
                render_simple_bordered_table(
                    doc,
                    headers=t_rows[0],
                    rows=t_rows[1:],
                    col_widths=col_w,
                    col_aligns=col_aligns,
                    font_pt=tbl_font,
                    line_spacing=1.1,
                    cell_pad=(24, 24, pad_lr, pad_lr),
                    omml_cache=omml_cache,
                    template_blue=is_t21,
                )
                sp_p = doc.add_paragraph()
                style_paragraph(sp_p, align="left", line_spacing=1.0, before_pt=0, after_pt=2)
            continue

        # Table & Figure Captions
        if stripped.startswith("*Table ") and stripped.endswith("*"):
            p = doc.add_paragraph()
            style_paragraph(p, align="center", line_spacing=1.15, before_pt=4, after_pt=2, keep_next=True)
            append_rich_text(p, stripped[1:-1], omml_cache, size_pt=11, base_bold=True, base_italic=True)
            continue
        if stripped.startswith("*Figure ") and stripped.endswith("*"):
            p = doc.add_paragraph()
            style_paragraph(p, align="center", line_spacing=1.15, before_pt=2, after_pt=6)
            append_rich_text(p, stripped[1:-1], omml_cache, size_pt=11, base_bold=True, base_italic=True)
            continue

        # Headings: Template Page 12 & Page 13
        if re.match(r"^#\s+CHAPTER\s+\d+", stripped, re.IGNORECASE):
            heading_txt = stripped[2:].strip().upper()
            p = doc.add_paragraph()
            style_paragraph(p, align="center", line_spacing=1.15, before_pt=0, after_pt=4,
                            keep_next=True, page_break_before=pop_page_break())
            add_run(p, heading_txt, size_pt=18, bold=True)
            continue

        if re.match(r"^#\s+APPENDIX\s+\d+", stripped, re.IGNORECASE):
            heading_txt = stripped[2:].strip().upper()
            p = doc.add_paragraph()
            style_paragraph(p, align="center", line_spacing=1.15, before_pt=0, after_pt=6,
                            keep_next=True, page_break_before=pop_page_break(), outline_level=0)
            add_run(p, heading_txt, size_pt=15, bold=True)
            continue

        if stripped.startswith("# "):
            heading_txt = stripped[2:].strip()
            p = doc.add_paragraph()
            pb = pop_page_break() if heading_txt.upper() == "REFERENCES" else False
            style_paragraph(p, align="left", line_spacing=1.2, before_pt=2, after_pt=6,
                            keep_next=True, page_break_before=pb, outline_level=0)
            append_rich_text(p, heading_txt, omml_cache, size_pt=16, base_bold=True)
            continue

        if stripped.startswith("## "):
            heading_txt = stripped[3:].strip()
            p = doc.add_paragraph()
            style_paragraph(p, align="left", line_spacing=1.2, before_pt=8, after_pt=3,
                            keep_next=True, outline_level=1)
            append_rich_text(p, heading_txt, omml_cache, size_pt=14, base_bold=True)
            continue

        if stripped.startswith("### "):
            heading_txt = stripped[4:].strip()
            p = doc.add_paragraph()
            style_paragraph(p, align="left", line_spacing=1.2, before_pt=5, after_pt=2,
                            keep_next=True, outline_level=2)
            append_rich_text(p, heading_txt, omml_cache, size_pt=12, base_bold=True)
            continue

        if stripped.startswith("$$") and stripped.endswith("$$"):
            expr = stripped[2:-2].strip()
            p = doc.add_paragraph()
            style_paragraph(p, align="center", line_spacing=1.15, before_pt=3, after_pt=3)
            om = omml_cache.get(("D", expr))
            if om is not None:
                p._p.append(copy.deepcopy(om))
            else:
                emit_simple_math_runs(p, expr, size_pt=12)
            continue

        lines = stripped.splitlines()
        if stripped.startswith("* ") or stripped.startswith("- ") or re.match(r"^\d+\.\s", stripped):
            for ll in lines:
                ll_str = ll.strip()
                if not ll_str:
                    continue
                if ll_str.startswith("* ") or ll_str.startswith("- "):
                    p = doc.add_paragraph()
                    style_paragraph(p, align="both", line_spacing=1.5 if not is_appendices else 1.15,
                                    before_pt=0, after_pt=2.5)
                    apply_bullet_numPr(p, bullet_num_id, ilvl=0)
                    append_rich_text(p, ll_str[2:].strip(), omml_cache, size_pt=12 if not is_appendices else 10.5)
                elif re.match(r"^\d+\.\s", ll_str):
                    p = doc.add_paragraph()
                    if is_references:
                        style_paragraph(p, align="left", line_spacing=1.0, before_pt=2, after_pt=5,
                                        left_indent_in=0.35, hanging_in=0.35)
                        append_rich_text(p, ll_str, omml_cache, size_pt=11.5)
                    else:
                        style_paragraph(p, align="both", line_spacing=1.5 if not is_appendices else 1.15,
                                        before_pt=0, after_pt=2.5, left_indent_in=0.28, hanging_in=0.22)
                        append_rich_text(p, ll_str, omml_cache, size_pt=12 if not is_appendices else 10.5)
                else:
                    p = doc.add_paragraph()
                    style_paragraph(p, align="both", line_spacing=1.5 if not is_appendices else 1.15,
                                    before_pt=0, after_pt=2.5, left_indent_in=0.50, hanging_in=0.18)
                    append_rich_text(p, ll_str, omml_cache, size_pt=12 if not is_appendices else 10.5)
            continue

        # Check trailing double-spaces BEFORE stripping line whitespace!
        raw_no_cr = [l.rstrip("\r") for l in lines]
        has_hard_breaks = any(l.endswith("  ") for l in raw_no_cr[:-1])
        p = doc.add_paragraph()
        sz_use = 10.5 if is_appendices else 12.0
        ls_use = 1.15 if is_appendices else 1.5
        if has_hard_breaks:
            align_use = "center" if (is_appendices and "ALLIANCE" in raw_no_cr[0]) else "left"
            style_paragraph(p, align=align_use, line_spacing=ls_use, before_pt=0, after_pt=3)
            for idx_l, l in enumerate(raw_no_cr):
                append_rich_text(p, l.strip(), omml_cache, size_pt=sz_use)
                if idx_l < len(raw_no_cr) - 1:
                    add_run(p, "\n", size_pt=sz_use)
        else:
            joined = " ".join(l.strip() for l in raw_no_cr)
            style_paragraph(p, align="both", line_spacing=ls_use, before_pt=0, after_pt=3.5)
            append_rich_text(p, joined, omml_cache, size_pt=sz_use)


# ---------------------------------------------------------------------------
# Pass-1 PDF Scanner for Exact Dynamic TOC / LOT / LOF Page Mapping
# ---------------------------------------------------------------------------
def extract_exact_page_map(pdf_path: str) -> dict:
    import pypdf
    reader = pypdf.PdfReader(pdf_path)
    pmap = {}
    roman = {5: "v", 6: "vi", 7: "vii", 8: "viii", 9: "ix", 10: "x", 11: "xi", 12: "xii"}

    arabic_start_idx = None
    for i, page in enumerate(reader.pages):
        txt = page.extract_text() or ""
        if re.search(r"\bCHAPTER\s+1\b", txt) and "TABLE OF CONTENTS" not in txt and "CHAPTER NO." not in txt:
            arabic_start_idx = i
            break

    if arabic_start_idx is None:
        return pmap

    for i, page in enumerate(reader.pages):
        txt = page.extract_text() or ""
        if i < 4:
            continue
        if i < arabic_start_idx:
            # Skip TOC pages themselves when scanning for LIST OF TABLES / FIGURES / SYMBOLS
            if "TABLE OF CONTENTS" in txt:
                continue
            pg_lbl = roman.get(i + 1, f"r{i+1}")
            if "ABSTRACT" in txt and "SPECIAL:ABSTRACT" not in pmap:
                pmap["SPECIAL:ABSTRACT"] = pg_lbl
            if "LIST OF TABLES" in txt and "SPECIAL:LIST OF TABLES" not in pmap:
                pmap["SPECIAL:LIST OF TABLES"] = pg_lbl
            if "LIST OF FIGURES" in txt and "SPECIAL:LIST OF FIGURES" not in pmap:
                pmap["SPECIAL:LIST OF FIGURES"] = pg_lbl
            if "LIST OF SYMBOLS" in txt and "SPECIAL:LIST OF SYMBOLS" not in pmap:
                pmap["SPECIAL:LIST OF SYMBOLS"] = pg_lbl
            continue

        arabic_no = str((i - arabic_start_idx) + 1)

        for m in re.finditer(r"(?:^|\n)\s*CHAPTER\s+(\d+)\b", txt):
            key = f"CHAPTER:{m.group(1)}"
            if key not in pmap:
                pmap[key] = arabic_no

        for m in re.finditer(r"(?:^|\n)\s*(\d+\.\d+)\s+[A-Z]", txt):
            key = f"SEC:{m.group(1)}"
            if key not in pmap:
                pmap[key] = arabic_no

        if re.search(r"(?:^|\n)\s*REFERENCES\b", txt) and "SPECIAL:REFERENCES" not in pmap:
            pmap["SPECIAL:REFERENCES"] = arabic_no

        for m in re.finditer(r"APPENDIX\s+(\d+):", txt):
            key = f"APPENDIX:{m.group(1)}"
            if key not in pmap:
                pmap[key] = arabic_no

        for m in re.finditer(r"Table\s+(\d+\.\d+):", txt):
            key = f"TABLE:{m.group(1)}"
            if key not in pmap:
                pmap[key] = arabic_no

        for m in re.finditer(r"Figure\s+(\d+\.\d+):", txt):
            key = f"FIGURE:{m.group(1)}"
            if key not in pmap:
                pmap[key] = arabic_no

    return pmap


def postprocess_docx_zip(docx_path: str):
    """Ensure settings.xml w:zoom has percent='100' and strip ZIP directory entries."""
    tmp_zip = docx_path + ".tmp"
    with zipfile.ZipFile(docx_path, "r") as zin, zipfile.ZipFile(tmp_zip, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            if item.is_dir():
                continue
            data = zin.read(item.filename)
            if item.filename == "word/settings.xml":
                root = etree.fromstring(data)
                zm = root.find(qn("w:zoom"))
                if zm is not None and not zm.get(qn("w:percent")):
                    zm.set(qn("w:percent"), "100")
                data = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone="yes")
            zout.writestr(item, data)
    shutil.move(tmp_zip, docx_path)


def assemble_docx(output_docx: str, omml_cache: dict, page_map: dict):
    chapter_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "chapters")
    chapter_files = sorted(glob.glob(os.path.join(chapter_dir, "*.md")))
    body_files = [f for f in chapter_files if os.path.basename(f) != "00_front_matter.md"]

    doc = Document()
    norm = doc.styles["Normal"]
    norm.font.name = "Times New Roman"
    norm.font.size = Pt(12)
    norm.font.color.rgb = RGBColor(0, 0, 0)
    rPr_norm = norm.element.get_or_add_rPr()
    set_rfonts(rPr_norm, "Times New Roman")
    _sort_xml_children(rPr_norm, RPR_ORDER)

    bullet_num_id = ensure_bullet_numbering(doc)
    build_prelim_unnumbered_pages(doc, omml_cache)
    build_roman_prelims(doc, omml_cache, page_map)

    sec3 = doc.add_section(WD_SECTION.NEW_PAGE)
    setup_section_geometry(sec3, pg_fmt="decimal", pg_start=1,
                           show_header=True, show_footer=True, include_asac_footer=True)

    for idx, fpath in enumerate(body_files):
        render_markdown_chapter(doc, fpath, omml_cache, bullet_num_id, is_first_body_chapter=(idx == 0))

    doc.save(output_docx)
    postprocess_docx_zip(output_docx)
    print(f"Saved DOCX: {output_docx} ({os.path.getsize(output_docx)/1024:.1f} KB)")


def update_front_matter_toc_lot_lof(page_map: dict):
    fm_path = "report/chapters/00_front_matter.md"
    with open(fm_path, "r", encoding="utf-8") as f:
        txt = f.read()

    out_lines = []
    mode = None
    for line in txt.splitlines():
        st = line.strip()
        if st == "## TABLE OF CONTENTS": mode = "TOC"
        elif st == "## LIST OF TABLES": mode = "LOT"
        elif st == "## LIST OF FIGURES": mode = "LOF"
        elif st.startswith("## LIST OF SYMBOLS"): mode = None

        if mode == "TOC" and st.startswith("|") and not re.match(r"^\|[\s\-:]+\|", st) and "Chapter No." not in st:
            cells = [c.strip() for c in st.split("|")[1:-1]]
            if len(cells) == 3:
                ch_c = cells[0].replace("**", "").strip()
                ti_c = cells[1].replace("**", "").strip()
                fb = cells[2].replace("**", "").strip()
                new_pg = lookup_toc_page(ch_c, ti_c, page_map, fb)
                pg_fmt = f"**{new_pg}**" if "**" in cells[2] else new_pg
                line = f"| {cells[0]} | {cells[1]} | {pg_fmt} |"
        elif mode == "LOT" and st.startswith("|") and not re.match(r"^\|[\s\-:]+\|", st) and "Table No." not in st:
            cells = [c.strip() for c in st.split("|")[1:-1]]
            if len(cells) == 3 and f"TABLE:{cells[0]}" in page_map:
                line = f"| {cells[0]} | {cells[1]} | {page_map[f'TABLE:{cells[0]}']} |"
        elif mode == "LOF" and st.startswith("|") and not re.match(r"^\|[\s\-:]+\|", st) and "Figure No." not in st:
            cells = [c.strip() for c in st.split("|")[1:-1]]
            if len(cells) == 3 and f"FIGURE:{cells[0]}" in page_map:
                line = f"| {cells[0]} | {cells[1]} | {page_map[f'FIGURE:{cells[0]}']} |"
        out_lines.append(line)

    with open(fm_path, "w", encoding="utf-8") as f:
        f.write("\n".join(out_lines) + "\n")


def main():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    chapter_dir = os.path.join(base_dir, "chapters")
    chapter_files = sorted(glob.glob(os.path.join(chapter_dir, "*.md")))

    output_docx = os.path.join(base_dir, "MessMate_Project_Report_Final.docx")
    downloads_docx = os.path.expanduser("~/Downloads/MessMate_Project_Report_Final.docx")

    omml_cache = compile_omml_cache(chapter_files)

    with tempfile.TemporaryDirectory() as tmpdir:
        print("--- PASS 1: Generating layout draft for exact page mapping ---")
        assemble_docx(output_docx, omml_cache, page_map={})
        subprocess.run(["soffice", "--headless", "--convert-to", "pdf", output_docx, "--outdir", tmpdir], check=True)
        pass1_pdf = os.path.join(tmpdir, "MessMate_Project_Report_Final.pdf")
        page_map = extract_exact_page_map(pass1_pdf)
        import pypdf
        p1_pages = len(pypdf.PdfReader(pass1_pdf).pages)
        print(f"Pass 1 Total Pages: {p1_pages} | Mapped entries: {len(page_map)}")

        print("--- PASS 2: Injecting exact verified page numbers into TOC, LOT, and LOF ---")
        update_front_matter_toc_lot_lof(page_map)
        assemble_docx(output_docx, omml_cache, page_map=page_map)

        val_script = "/Users/harshavardhanbk/.gemini/config/skills/docx/scripts/office/validate.py"
        if os.path.exists(val_script):
            subprocess.run(["python3", val_script, output_docx, "--auto-repair"], check=True)

        final_pdf_out = os.path.join(base_dir, "MessMate_Project_Report_Final.pdf")
        subprocess.run(["soffice", "--headless", "--convert-to", "pdf", output_docx, "--outdir", base_dir], check=True)
        final_pages = len(pypdf.PdfReader(final_pdf_out).pages)
        print(f"FINAL DOCX Rendered PDF Pages: {final_pages}")

        # Sync Master Markdown
        from compile_report_pdf import sync_master_markdown
        sync_master_markdown(chapter_dir, os.path.join(base_dir, "MessMate_Project_Report_Final.md"))

        shutil.copy2(output_docx, downloads_docx)
        downloads_pdf = os.path.expanduser("~/Downloads/MessMate_Project_Report_Final.pdf")
        shutil.copy2(final_pdf_out, downloads_pdf)
        print(f"Saved Downloads DOCX: {downloads_docx}")
        print(f"Saved Downloads PDF : {downloads_pdf}")


if __name__ == "__main__":
    main()
