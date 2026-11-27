#!/usr/bin/env python3
"""
Publication-Grade Academic PDF Compiler for Design Project Report
Strictly adheres to Dr. M. Selvam's format:
- A4 size, 1.5" left margin (for binding), 1.0" top/bottom/right margins
- Times-Roman typography, 1.5 line spacing, Justified text alignment
- Dedicated Cover Page & Bonafide Certificate adhering to Appendix 1 & Appendix 2
- Official Alliance Crest Logo on Cover & Certificate
- Official NAAC Grade A+ Header Banner on Declaration & Acknowledgement
- Preliminary pages: Roman numerals (v to x) on pages 5-10
- Chapter pages: Running headers & footers with Arabic numerals (Page 1 to Page 43)
- Synchronized Master Markdown (report/MessMate_Project_Report_Final.md)
"""

import os
import sys
import re
import html
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, Preformatted, Image
)
from reportlab.pdfgen import canvas

# A4 Dimensions: 595.27 x 841.89 points
PAGE_WIDTH, PAGE_HEIGHT = A4
LEFT_MARGIN = 1.5 * inch    # 108 points (for binding)
RIGHT_MARGIN = 1.0 * inch   # 72 points
TOP_MARGIN = 1.0 * inch     # 72 points
BOTTOM_MARGIN = 1.0 * inch  # 72 points
USABLE_WIDTH = PAGE_WIDTH - LEFT_MARGIN - RIGHT_MARGIN  # 415.27 points
USABLE_HEIGHT = PAGE_HEIGHT - TOP_MARGIN - BOTTOM_MARGIN # 697.89 points


class AcademicNumberedCanvas(canvas.Canvas):
    """
    Two-pass canvas to calculate total page counts and render professional
    academic running headers and footers with distinct Roman/Arabic numbering.
    """
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_page_decorations(num_pages)
            super().showPage()
        super().save()

    def draw_page_decorations(self, total_pages):
        page_num = self._pageNumber
        
        # Suppress headers/footers on preliminary cover/certificate/declaration pages (Pages 1 to 4)
        if page_num <= 4:
            return

        self.saveState()
        self.setFont("Times-Roman", 9.5)
        self.setStrokeColor(colors.HexColor("#718096"))
        self.setLineWidth(0.5)

        # Running Header (Only on Chapter pages >= 11, starting at Chapter 1)
        if page_num >= 11:
            header_text = "MESSMATE: MONOCULAR TABLEWARE OPTOMETRY & DIETARY INTELLIGENCE"
            self.drawRightString(PAGE_WIDTH - RIGHT_MARGIN, PAGE_HEIGHT - TOP_MARGIN + 12, header_text)
            self.line(LEFT_MARGIN, PAGE_HEIGHT - TOP_MARGIN + 6, PAGE_WIDTH - RIGHT_MARGIN, PAGE_HEIGHT - TOP_MARGIN + 6)

        # Running Footer (Pages 5 onwards)
        footer_left = "Dept. of Computer Science & Engineering, ASAC"
        self.drawString(LEFT_MARGIN, BOTTOM_MARGIN - 18, footer_left)
        self.line(LEFT_MARGIN, BOTTOM_MARGIN - 8, PAGE_WIDTH - RIGHT_MARGIN, BOTTOM_MARGIN - 8)

        # Page numbering logic:
        # Pages 1 to 4: No page numbers (Cover, Certificate, Declaration, Acknowledgement)
        # Pages 5 to 10: Roman numerals (v to x)
        # Pages 11 onwards: Arabic numerals (Page 1, Page 2...)
        if page_num <= 10:
            roman_numerals = ["", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"]
            page_str = roman_numerals[page_num] if page_num < len(roman_numerals) else str(page_num)
        else:
            arabic_page = page_num - 10
            page_str = f"Page {arabic_page}"

        self.drawRightString(PAGE_WIDTH - RIGHT_MARGIN, BOTTOM_MARGIN - 18, page_str)
        self.restoreState()


def get_academic_styles():
    styles = getSampleStyleSheet()

    # ------------------ Cover Page Styles ------------------
    styles.add(ParagraphStyle(
        name='CoverTitle',
        fontName='Times-Bold',
        fontSize=16.5,
        leading=20.5,
        alignment=1,  # Centered
        spaceAfter=10
    ))

    styles.add(ParagraphStyle(
        name='CoverReportOn',
        fontName='Times-Bold',
        fontSize=12.5,
        leading=16.5,
        alignment=1,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='CoverSubmittedBy',
        fontName='Times-Italic',
        fontSize=12.5,
        leading=15.5,
        alignment=1,
        spaceAfter=4
    ))

    styles.add(ParagraphStyle(
        name='CoverCandidate',
        fontName='Times-Bold',
        fontSize=12,
        leading=15.5,
        alignment=1,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='CoverFulfillment',
        fontName='Times-Italic',
        fontSize=11.5,
        leading=14.5,
        alignment=1,
        spaceAfter=4
    ))

    styles.add(ParagraphStyle(
        name='CoverDegree',
        fontName='Times-Bold',
        fontSize=14.5,
        leading=18,
        alignment=1,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='CoverSupervisor',
        fontName='Times-Roman',
        fontSize=11.5,
        leading=15,
        alignment=1,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='CoverCollegeUniv',
        fontName='Times-Bold',
        fontSize=13,
        leading=16.5,
        alignment=1,
        spaceAfter=0
    ))

    # ------------------ Certificate Styles ------------------
    styles.add(ParagraphStyle(
        name='CertHeader',
        fontName='Times-Bold',
        fontSize=11.5,
        leading=14.5,
        alignment=1,
        spaceAfter=4
    ))

    styles.add(ParagraphStyle(
        name='CertAddress',
        fontName='Times-Roman',
        fontSize=9.5,
        leading=12.5,
        alignment=1,
        spaceAfter=6
    ))

    styles.add(ParagraphStyle(
        name='CertHeading',
        fontName='Times-Bold',
        fontSize=14,
        leading=18,
        alignment=1,
        spaceBefore=6,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='CertBody',
        fontName='Times-Roman',
        fontSize=11.5,
        leading=17,
        alignment=4,  # Justified
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='CertCand',
        fontName='Times-Roman',
        fontSize=10.5,
        leading=14,
        alignment=0
    ))

    styles.add(ParagraphStyle(
        name='CertSignLeft',
        fontName='Times-Roman',
        fontSize=9.5,
        leading=13,
        alignment=0
    ))

    styles.add(ParagraphStyle(
        name='CertSignRight',
        fontName='Times-Roman',
        fontSize=9.5,
        leading=13,
        alignment=0
    ))

    styles.add(ParagraphStyle(
        name='CertExtTitle',
        fontName='Times-Bold',
        fontSize=10,
        leading=13,
        alignment=0
    ))

    styles.add(ParagraphStyle(
        name='CertExt',
        fontName='Times-Roman',
        fontSize=9.5,
        leading=13,
        alignment=0
    ))

    # ------------------ Declaration & Acknowledgement Styles ------------------
    styles.add(ParagraphStyle(
        name='DeclHeading',
        fontName='Times-Bold',
        fontSize=15,
        leading=19,
        alignment=1,
        spaceBefore=8,
        spaceAfter=10
    ))

    styles.add(ParagraphStyle(
        name='DeclBody',
        fontName='Times-Roman',
        fontSize=11.5,
        leading=16.5,
        alignment=4,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='DeclPlaceDate',
        fontName='Times-Roman',
        fontSize=11,
        leading=15,
        alignment=0,
        spaceAfter=0
    ))

    styles.add(ParagraphStyle(
        name='AckHeading',
        fontName='Times-Bold',
        fontSize=15,
        leading=19,
        alignment=1,
        spaceBefore=8,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='AckBody',
        fontName='Times-Roman',
        fontSize=10.5,
        leading=15,
        alignment=4,
        spaceAfter=6
    ))

    # ------------------ Abstract Styles ------------------
    styles.add(ParagraphStyle(
        name='AbstractHeading',
        fontName='Times-Bold',
        fontSize=15,
        leading=19,
        alignment=1,
        spaceBefore=4,
        spaceAfter=8
    ))

    styles.add(ParagraphStyle(
        name='AbstractBody',
        fontName='Times-Roman',
        fontSize=10.8,
        leading=14.8,
        alignment=4,
        spaceAfter=5
    ))

    styles.add(ParagraphStyle(
        name='AbstractKeywords',
        fontName='Times-Roman',
        fontSize=10.5,
        leading=14,
        alignment=4,
        spaceBefore=4,
        spaceAfter=0
    ))

    # ------------------ Body & Chapter Styles ------------------
    # Base Text Style: Times-Roman 11pt, 1.36 line spacing (leading 15pt)
    styles.add(ParagraphStyle(
        name='AcademicBody',
        fontName='Times-Roman',
        fontSize=11,
        leading=15,
        spaceAfter=3.5,
        alignment=4  # Justified
    ))

    styles.add(ParagraphStyle(
        name='AcademicBullet',
        fontName='Times-Roman',
        fontSize=11,
        leading=14.5,
        spaceAfter=2,
        alignment=4
    ))

    styles.add(ParagraphStyle(
        name='AcademicChapterNumber',
        fontName='Times-Bold',
        fontSize=16,
        leading=20,
        spaceBefore=6,
        spaceAfter=2,
        alignment=1  # Centered
    ))

    styles.add(ParagraphStyle(
        name='AcademicChapterHeader',
        fontName='Times-Bold',
        fontSize=15,
        leading=19,
        spaceBefore=2,
        spaceAfter=6,
        alignment=1  # Centered
    ))

    styles.add(ParagraphStyle(
        name='AcademicSectionHeader',
        fontName='Times-Bold',
        fontSize=12.5,
        leading=16,
        spaceBefore=6,
        spaceAfter=3,
        keepWithNext=True
    ))

    styles.add(ParagraphStyle(
        name='AcademicSubSectionHeader',
        fontName='Times-Bold',
        fontSize=10.5,
        leading=14,
        spaceBefore=4,
        spaceAfter=2,
        keepWithNext=True
    ))

    # Table & Caption Styles
    styles.add(ParagraphStyle(
        name='TableCaption',
        fontName='Times-Italic',
        fontSize=9,
        leading=12,
        alignment=1,
        spaceBefore=4,
        spaceAfter=3,
        keepWithNext=True
    ))

    styles.add(ParagraphStyle(
        name='TableCell',
        fontName='Times-Roman',
        fontSize=8,
        leading=10,
        alignment=0
    ))

    styles.add(ParagraphStyle(
        name='TableCellCenter',
        fontName='Times-Roman',
        fontSize=8,
        leading=10,
        alignment=1
    ))

    styles.add(ParagraphStyle(
        name='TableHeaderCell',
        fontName='Times-Bold',
        fontSize=8,
        leading=10,
        alignment=1
    ))

    styles.add(ParagraphStyle(
        name='CompactTableCell',
        fontName='Times-Roman',
        fontSize=7,
        leading=8.5,
        alignment=0
    ))

    styles.add(ParagraphStyle(
        name='CompactTableHeaderCell',
        fontName='Times-Bold',
        fontSize=7,
        leading=8.5,
        alignment=1
    ))

    styles.add(ParagraphStyle(
        name='EquationText',
        fontName='Times-Italic',
        fontSize=10,
        leading=14,
        alignment=1,
        spaceBefore=3,
        spaceAfter=3
    ))

    styles.add(ParagraphStyle(
        name='CodeListing',
        fontName='Courier',
        fontSize=6.0,
        leading=7.4,
        spaceBefore=0,
        spaceAfter=0
    ))

    return styles


def sanitize_reportlab_xml(text):
    """Sanitize and translate markdown inline syntax to safe ReportLab XML."""
    if not text:
        return ""
    
    text = text.replace('&nbsp;', '&#160;')
    text = re.sub(r'<br\s*/?>', '<br/>', text, flags=re.IGNORECASE)
    
    # Standalone ampersands
    text = re.sub(r'&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)', '&amp;', text)
    
    # Bold italic
    text = re.sub(r'\*\*\*(.*?)\*\*\*', r'<b><i>\1</i></b>', text)
    # Bold
    text = re.sub(r'\*\*(.*?)\*\*', r'<b>\1</b>', text)
    # Italic
    text = re.sub(r'\*(.*?)\*', r'<i>\1</i>', text)
    # Inline code
    text = re.sub(r'`(.*?)`', r'<font face="Courier">\1</font>', text)
    
    # LaTeX clean display
    text = re.sub(r'\$\$(.*?)\$\$', r'<b><i>[ \1 ]</i></b>', text)
    text = re.sub(r'\$(.*?)\$', r'<i>\1</i>', text)
    
    # Hyperlinks
    text = re.sub(r'\[(.*?)\]\((.*?)\)', r'<font color="#0000EE"><u>\1</u></font>', text)
    
    # Mask valid tags before escaping bare < and >
    valid_tags = ['<b>', '</b>', '<i>', '</i>', '<u>', '</u>', '<br/>', '</font>']
    for idx, vt in enumerate(valid_tags):
        text = text.replace(vt, f'___VALID_TAG_{idx}___')
    font_tags = re.findall(r'<font[^>]*>', text)
    for idx, ft in enumerate(font_tags):
        text = text.replace(ft, f'___FONT_TAG_{idx}___')
        
    text = text.replace('<', '&lt;').replace('>', '&gt;')
    
    for idx, vt in enumerate(valid_tags):
        text = text.replace(f'___VALID_TAG_{idx}___', vt)
    for idx, ft in enumerate(font_tags):
        text = text.replace(f'___FONT_TAG_{idx}___', ft)
        
    return text


def build_front_matter_story(filepath, styles):
    """
    Build specialized, pixel-perfect flowables for preliminary pages 1 to 10:
    1: Cover Page
    2: Bonafide Certificate
    3: Declaration
    4: Acknowledgement
    5: Abstract (page v)
    6: Table of Contents Part 1 (page vi)
    7: Table of Contents Part 2 (page vii)
    8: List of Tables (page viii)
    9: List of Figures (page ix)
    10: List of Symbols (page x)
    """
    story = []
    crest_path = "report/assets/alliance_crest_logo.jpg"
    banner_path = "report/assets/alliance_header_banner.jpg"

    # ==================== PAGE 1: COVER PAGE ====================
    title_text = (
        "MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT "
        "AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY "
        "AND DINOv2 FEATURE RECONSTRUCTION"
    )
    story.append(Paragraph(title_text, styles['CoverTitle']))
    story.append(Spacer(1, 10))

    report_on = "A PROJECT REPORT ON<br/><b>E1CSA313 / E1ITA306 – DESIGN PROJECT – I / II</b>"
    story.append(Paragraph(report_on, styles['CoverReportOn']))
    story.append(Spacer(1, 8))

    story.append(Paragraph("<i>Submitted by</i>", styles['CoverSubmittedBy']))
    story.append(Spacer(1, 4))

    cands_html = (
        "<b>HARSHAVARDHAN BK (Reg. No: 2411021061475)</b><br/>"
        "<b>PRAVEEN KUMAR G (Reg. No: 2411021061449)</b><br/>"
        "<b>VIKAS JADHAV (Reg. No: 2411021061485)</b><br/>"
        "<b>KUSHAL R (Reg. No: 2411021061474)</b>"
    )
    story.append(Paragraph(cands_html, styles['CoverCandidate']))
    story.append(Spacer(1, 8))

    story.append(Paragraph("<i>in partial fulfillment for the award of the degree of</i>", styles['CoverFulfillment']))
    story.append(Spacer(1, 4))

    deg_html = (
        "<b>BACHELOR OF TECHNOLOGY</b><br/>"
        "<font size=12><b>IN</b></font><br/>"
        "<b>COMPUTER SCIENCE AND ENGINEERING</b>"
    )
    story.append(Paragraph(deg_html, styles['CoverDegree']))
    story.append(Spacer(1, 8))

    sup_html = (
        "<i>Under the Supervision of</i><br/>"
        "<b>Dr. M. SELVAM</b><br/>"
        "<font size=11><b>SUPERVISOR</b></font><br/>"
        "<font size=10.5>Professor, Department of Computer Science and Engineering</font>"
    )
    story.append(Paragraph(sup_html, styles['CoverSupervisor']))
    story.append(Spacer(1, 8))

    if os.path.exists(crest_path):
        crest_img = Image(crest_path, width=1.35 * inch, height=1.35 * (225 / 240) * inch)
        crest_img.hAlign = 'CENTER'
        story.append(crest_img)
    story.append(Spacer(1, 8))

    univ_html = (
        "<b>ALLIANCE SCHOOL OF ADVANCED COMPUTING</b><br/>"
        "<font size=15><b>ALLIANCE UNIVERSITY: BANGALORE – 562106</b></font><br/>"
        "<b>MAY 2026</b>"
    )
    story.append(Paragraph(univ_html, styles['CoverCollegeUniv']))
    story.append(PageBreak())

    # ==================== PAGE 2: BONAFIDE CERTIFICATE ====================
    header_html = (
        "<b>ALLIANCE SCHOOL OF ADVANCED COMPUTING</b><br/>"
        "<b>ALLIANCE UNIVERSITY</b><br/>"
        "<font size=9.5>Chikkahagade Cross, Chandapura-Anekal Main Road, Bangalore – 562106</font>"
    )
    story.append(Paragraph(header_html, styles['CertHeader']))
    story.append(Spacer(1, 6))

    if os.path.exists(crest_path):
        crest_img2 = Image(crest_path, width=1.15 * inch, height=1.15 * (225 / 240) * inch)
        crest_img2.hAlign = 'CENTER'
        story.append(crest_img2)
    story.append(Spacer(1, 6))

    story.append(Paragraph("<b>BONAFIDE CERTIFICATE</b>", styles['CertHeading']))
    story.append(Spacer(1, 8))

    cert_text = (
        "This is to certify that the Design Project – I / II report entitled "
        "<b>“MESSMATE: A DUAL-TRACK REVERSE FRICTION ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY "
        "INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY AND DINOv2 FEATURE RECONSTRUCTION”</b> is the "
        "bonafide work carried out by:"
    )
    story.append(Paragraph(cert_text, styles['CertBody']))
    story.append(Spacer(1, 4))

    cand_data = [
        [Paragraph("<b>&bull; HARSHAVARDHAN BK</b> (Reg. No: 2411021061475)", styles['CertCand']),
         Paragraph("<b>&bull; PRAVEEN KUMAR G</b> (Reg. No: 2411021061449)", styles['CertCand'])],
        [Paragraph("<b>&bull; VIKAS JADHAV</b> (Reg. No: 2411021061485)", styles['CertCand']),
         Paragraph("<b>&bull; KUSHAL R</b> (Reg. No: 2411021061474)", styles['CertCand'])],
    ]
    t_cands = Table(cand_data, colWidths=[USABLE_WIDTH * 0.5, USABLE_WIDTH * 0.5])
    t_cands.setStyle(TableStyle([
        ('TOPPADDING', (0, 0), (-1, -1), 1),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 1),
        ('LEFTPADDING', (0, 0), (-1, -1), 4),
        ('RIGHTPADDING', (0, 0), (-1, -1), 4),
    ]))
    story.append(t_cands)
    story.append(Spacer(1, 6))

    cert_sub = (
        "submitted in partial fulfillment of the requirements for the award of the degree of "
        "<b>Bachelor of Technology in Computer Science and Engineering</b> from Alliance School of "
        "Advanced Computing, Alliance University during the academic year 2024–2028."
    )
    story.append(Paragraph(cert_sub, styles['CertBody']))
    story.append(Spacer(1, 14))

    # Dual Signature Block (Supervisor left, HOD right)
    sig_data = [
        [
            Paragraph("_____________________________<br/><b>Dr. M. SELVAM</b><br/><b>SUPERVISOR</b><br/>Professor, Dept. of CSE<br/>Alliance School of Advanced Computing<br/>Alliance University, Bangalore – 562106", styles['CertSignLeft']),
            Paragraph("_____________________________<br/><b>Dr. RAMALAKSHMI K</b><br/><b>HEAD OF THE DEPARTMENT</b><br/>Department of Computer Science &amp; Engineering<br/>Alliance School of Advanced Computing<br/>Alliance University, Bangalore – 562106", styles['CertSignRight'])
        ]
    ]
    t_sig = Table(sig_data, colWidths=[USABLE_WIDTH * 0.5, USABLE_WIDTH * 0.5])
    t_sig.setStyle(TableStyle([
        ('TOPPADDING', (0, 0), (-1, -1), 2),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 2),
        ('LEFTPADDING', (0, 0), (-1, -1), 4),
        ('RIGHTPADDING', (0, 0), (-1, -1), 4),
    ]))
    story.append(t_sig)
    story.append(Spacer(1, 12))

    ext_data = [
        [Paragraph("<b>External Examiners:</b>", styles['CertExtTitle']), Paragraph("", styles['CertExtTitle'])],
        [Paragraph("1. Name: ____________________________________", styles['CertExt']), Paragraph("Signature: _______________________", styles['CertExt'])],
        [Paragraph("2. Name: ____________________________________", styles['CertExt']), Paragraph("Signature: _______________________", styles['CertExt'])],
    ]
    t_ext = Table(ext_data, colWidths=[USABLE_WIDTH * 0.6, USABLE_WIDTH * 0.4])
    t_ext.setStyle(TableStyle([
        ('SPAN', (0, 0), (1, 0)),
        ('TOPPADDING', (0, 0), (-1, -1), 1),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 1),
        ('LEFTPADDING', (0, 0), (-1, -1), 2),
        ('RIGHTPADDING', (0, 0), (-1, -1), 2),
    ]))
    story.append(t_ext)
    story.append(PageBreak())

    # ==================== PAGE 3: DECLARATION ====================
    if os.path.exists(banner_path):
        b_img = Image(banner_path, width=4.8 * inch, height=4.8 * (193 / 940) * inch)
        b_img.hAlign = 'CENTER'
        story.append(b_img)
    story.append(Spacer(1, 10))

    story.append(Paragraph("<b>DECLARATION</b>", styles['DeclHeading']))
    story.append(Spacer(1, 10))

    decl_p1 = (
        "We hereby declare that the Design Project report titled <b>“MESSMATE: A DUAL-TRACK REVERSE FRICTION "
        "ARCHITECTURE FOR AMBIENT AND CALIBRATED DIETARY INTELLIGENCE VIA MONOCULAR TABLEWARE OPTOMETRY "
        "AND DINOv2 FEATURE RECONSTRUCTION”</b> submitted to Alliance School of Advanced Computing, "
        "Alliance University, Bangalore, for the award of the degree of <b>Bachelor of Technology in "
        "Computer Science and Engineering</b>, represents our original work carried out under the "
        "supervision of <b>Dr. M. Selvam</b>, Professor, Department of Computer Science and Engineering."
    )
    story.append(Paragraph(decl_p1, styles['DeclBody']))
    story.append(Spacer(1, 6))

    decl_p2 = (
        "We confirm that this report truly represents our work undertaken as a part of our academic "
        "curriculum. This work has not been submitted previously, in part or in full, for the award of "
        "any other degree, diploma, fellowship, or similar title to any other university or institution. "
        "We also confirm that the technical findings, system architectures, mathematical formulations, "
        "and source implementations contained herein have been discussed and deliberated with our faculty supervisor."
    )
    story.append(Paragraph(decl_p2, styles['DeclBody']))
    story.append(Spacer(1, 12))

    cand_rows = [
        [Paragraph("<b>Candidate Name</b>", styles['TableHeaderCell']), Paragraph("<b>Register Number</b>", styles['TableHeaderCell']), Paragraph("<b>Signature</b>", styles['TableHeaderCell'])],
        [Paragraph("<b>HARSHAVARDHAN BK</b>", styles['TableCell']), Paragraph("2411021061475", styles['TableCellCenter']), Paragraph("_______________________", styles['TableCellCenter'])],
        [Paragraph("<b>PRAVEEN KUMAR G</b>", styles['TableCell']), Paragraph("2411021061449", styles['TableCellCenter']), Paragraph("_______________________", styles['TableCellCenter'])],
        [Paragraph("<b>VIKAS JADHAV</b>", styles['TableCell']), Paragraph("2411021061485", styles['TableCellCenter']), Paragraph("_______________________", styles['TableCellCenter'])],
        [Paragraph("<b>KUSHAL R</b>", styles['TableCell']), Paragraph("2411021061474", styles['TableCellCenter']), Paragraph("_______________________", styles['TableCellCenter'])],
    ]
    t_cand = Table(cand_rows, colWidths=[USABLE_WIDTH * 0.45, USABLE_WIDTH * 0.25, USABLE_WIDTH * 0.3])
    t_cand.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDF2F7')),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E0')),
        ('TOPPADDING', (0, 0), (-1, -1), 2.5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 2.5),
        ('LEFTPADDING', (0, 0), (-1, -1), 4),
        ('RIGHTPADDING', (0, 0), (-1, -1), 4),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ]))
    story.append(t_cand)
    story.append(Spacer(1, 14))

    place_date = "<b>Place:</b> Bangalore<br/><b>Date:</b> May 15, 2026"
    story.append(Paragraph(place_date, styles['DeclPlaceDate']))
    story.append(PageBreak())

    # ==================== PAGE 4: ACKNOWLEDGEMENT ====================
    if os.path.exists(banner_path):
        b_img2 = Image(banner_path, width=4.8 * inch, height=4.8 * (193 / 940) * inch)
        b_img2.hAlign = 'CENTER'
        story.append(b_img2)
    story.append(Spacer(1, 8))

    story.append(Paragraph("<b>ACKNOWLEDGEMENT</b>", styles['AckHeading']))
    story.append(Spacer(1, 8))

    ack_paragraphs = [
        "The satisfaction and technical accomplishment that accompany the completion of this design "
        "project would remain incomplete without expressing our deepest gratitude to the faculty, "
        "administration, and mentors whose constant encouragement and scientific guidance crowned our "
        "efforts with success.",

        "We express our profound gratitude to our project supervisor, <b>Dr. M. Selvam</b>, Professor, "
        "Department of Computer Science and Engineering, and Chief Project Coordinator, for his sustained "
        "technical counsel, incisive critique of computer vision pipelines, and patient guidance throughout "
        "the design, mathematical formulation, and experimental validation of this project.",

        "We extend our sincere thanks to Project Coordinators <b>Dr. Asha Kurian</b>, <b>Dr. Rajasekar R</b>, "
        "and <b>Dr. Durgadevi P</b>, Department of Computer Science and Engineering, for their streamlined "
        "coordination, constructive review feedback, and infrastructural facilitation across the design milestones.",

        "We record our heartfelt gratitude to <b>Dr. Ramalakshmi K</b>, Head of the Department of Computer "
        "Science and Engineering, <b>Dr. Shekhar R</b>, and <b>Dr. Oswalt Manoj S</b>, for providing the "
        "high-performance computational infrastructure and laboratory facilities essential for executing "
        "our deep learning benchmarks. We are equally indebted to <b>Dr. Vullikant Vivek</b>, Deputy Director, "
        "for administrative support and academic encouragement.",

        "We avail this opportunity to express our deep sense of gratitude and hearty thanks to the Management "
        "of Alliance University, for providing world-class infrastructure, congenial research atmosphere, "
        "and academic encouragement. We express our gratitude to the teaching and non-teaching staff of the "
        "Department of Computer Science and Engineering who supported us during this project.",

        "Lastly, we express our boundless appreciation to our parents, family members, and peers whose "
        "sacrifices, understanding, continuous boost of confidence, and unwavering encouragement sustained "
        "our motivation throughout this academic pursuit."
    ]
    for p in ack_paragraphs:
        story.append(Paragraph(p, styles['AckBody']))
        story.append(Spacer(1, 3))

    story.append(Spacer(1, 6))

    cand_names_data = [
        [Paragraph("<b>HARSHAVARDHAN BK</b>", styles['TableCellCenter']),
         Paragraph("<b>PRAVEEN KUMAR G</b>", styles['TableCellCenter']),
         Paragraph("<b>VIKAS JADHAV</b>", styles['TableCellCenter']),
         Paragraph("<b>KUSHAL R</b>", styles['TableCellCenter'])]
    ]
    t_names = Table(cand_names_data, colWidths=[USABLE_WIDTH * 0.25] * 4)
    t_names.setStyle(TableStyle([
        ('TOPPADDING', (0, 0), (-1, -1), 2),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 2),
        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
    ]))
    story.append(t_names)
    story.append(PageBreak())

    # ==================== PAGE 5: ABSTRACT ====================
    story.append(Paragraph("<b>ABSTRACT</b>", styles['AbstractHeading']))
    story.append(Spacer(1, 8))

    abs_p1 = (
        "Nutritional self-monitoring is an established prerequisite for managing metabolic disorders, "
        "athletic conditioning, and clinical dietary compliance. However, digital health platforms suffer "
        "from a systemic failure characterized by the <i>Friction-Precision Dilemma</i>. On one hand, manual "
        "self-reporting applications (e.g., MyFitnessPal) demand tedious ingredient lookups and kitchen-scale "
        "mass determinations; user logging adherence plunges from 68% in Week 1 to 21% by Week 12. On the other "
        "hand, commercial automated vision applications (e.g., Cal AI) promise effortless monocular capture "
        "but propagate fraudulent point precision (asserting “542 kcal” from a 2D image) while ignoring "
        "fundamental optical constraints: projective scale ambiguity, unobserved 3D vessel depth, occluded "
        "ingredient layers, and invisible cooking oils (9 kcal/g)."
    )
    abs_p2 = (
        "This project presents <b>MessMate</b>, an end-to-end dietary intelligence platform built upon a "
        "<b>Dual-Track Reverse Friction Architecture</b>. MessMate resolves the trade-off by decoupling daily "
        "logging effort from mathematical precision. In <b>Track 1 (Ambient Fast-Path, 90% of encounters)</b>, "
        "the user performs a sub-3-second monocular capture. The edge client guides camera tilt (35° ≤ θ ≤ 60°), "
        "while the server perception pipeline executes FastSAM instance segmentation, DINOv2 self-supervised "
        "visual Re-Identification, and Depth Anything V2 monocular metric depth estimation. Outputs are bounded "
        "by non-parametric split-conformal uncertainty intervals ([p10, p90]) rather than deceptive single-point "
        "integers, paired with dynamic 1-tap refill chips and a strict attention budget (≤ 1 question per meal)."
    )
    abs_p3 = (
        "In <b>Track 2 (Calibrated Precision Engine, on demand)</b>, the system anchors scale to physical "
        "reality through <b>Subsystem 05 Tableware Optometry</b>. Using a precision-printed ISO 216 A4 checkerboard "
        "target (7 × 9 grid, 20.0 mm squares), the system executes sub-pixel corner extraction (<code>cv2.findChessboardCornersSB</code>) "
        "and Perspective-n-Point pose recovery (<code>cv2.solvePnP</code>). Exploiting the projective invariance "
        "of the tableware rim ellipse under perspective tilt (Z = f · D_true / d_major), the engine recovers true "
        "metric depth without LiDAR sensors. Net food volume is derived via closed-form double-surface numerical "
        "integration (V = ∬ [Z_bottom - Z_food] dA) and mapped to mass and nutrients via certified density tables "
        "(ρ) from ICMR-NIN IFCT 2017 and USDA FoodData Central."
    )
    abs_p4 = (
        "The system was evaluated across Nutrition5k, UNIMIB2016, and a curated South Asian meal testbed. In "
        "laboratory optometry trials, tableware rim recovery achieved an error of ±1.08% (&lt; 1.5 mm). Net "
        "volumetric subtraction yielded a MAPE of 6.8% on solid and granular foods, compared to 34.2% for "
        "uncalibrated heuristics and 48.6% for zero-shot VLMs. End-to-end pipeline latency averaged 428 ms. A "
        "regression suite of 224 automated tests confirmed zero system invariant violations. MessMate demonstrates "
        "that combining monocular projective optometry with calibrated tableware priors provides an academically "
        "defensible, clinically honest, and friction-free path for long-term dietary intelligence."
    )
    for p in [abs_p1, abs_p2, abs_p3, abs_p4]:
        story.append(Paragraph(p, styles['AbstractBody']))
        story.append(Spacer(1, 3))

    story.append(Spacer(1, 6))
    kw = "<b>Keywords:</b> Dietary Assessment, Tableware Optometry, Computer Vision, Monocular Depth Estimation, DINOv2, Conformal Prediction, Indian Food Composition Tables, Mobile Health."
    story.append(Paragraph(kw, styles['AbstractKeywords']))
    story.append(PageBreak())

    # ==================== PAGES 6-10: TOC, LOT, LOF, LOS ====================
    # Read raw content from 00_front_matter.md for sections 6 to 10
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    pages = content.split('<div style="page-break-after: always;"></div>')
    # pages[5] is TOC Part 1, pages[6] is TOC Part 2, pages[7] is LOT, pages[8] is LOF, pages[9] is LOS
    for p_idx in range(5, len(pages)):
        p_text = pages[p_idx].strip().strip('-').strip()
        if not p_text:
            continue

        p_blocks = [b.strip() for b in p_text.split('\n\n') if b.strip()]
        for block in p_blocks:
            if block.startswith('## '):
                h_text = sanitize_reportlab_xml(block[3:])
                story.append(Paragraph(f"<b>{h_text}</b>", styles['AcademicChapterHeader']))
                story.append(Spacer(1, 6))
            elif block.startswith('|') and block.endswith('|'):
                table_lines = block.splitlines()
                table_rows = []
                for tl in table_lines:
                    tl_str = tl.strip()
                    if re.match(r'^\|[\s\-:]+(\|[\s\-:]+)+\|$', tl_str):
                        continue
                    if tl_str.startswith('|') and tl_str.endswith('|'):
                        cells = [c.strip() for c in tl_str.split('|')[1:-1]]
                        table_rows.append(cells)

                if table_rows:
                    col_count = len(table_rows[0])
                    # Determine column widths
                    if col_count == 3:
                        # TOC, LOT, LOF
                        col_widths = [52, USABLE_WIDTH - 104, 52]
                    elif col_count == 5:
                        # LOS
                        col_widths = [42, 128, 50, 55, USABLE_WIDTH - 275]
                    else:
                        col_widths = [USABLE_WIDTH / col_count] * col_count

                    formatted_data = []
                    for r_idx, row in enumerate(table_rows):
                        formatted_row = []
                        for c_idx, cell in enumerate(row):
                            clean_cell = sanitize_reportlab_xml(cell)
                            if r_idx == 0:
                                style_to_use = styles['TableHeaderCell']
                            else:
                                if col_count == 3:
                                    if c_idx == 0 or c_idx == 2:
                                        style_to_use = styles['TableCellCenter']
                                    else:
                                        style_to_use = styles['TableCell']
                                else:
                                    style_to_use = styles['TableCell']
                            formatted_row.append(Paragraph(clean_cell, style_to_use))
                        formatted_data.append(formatted_row)

                    t = Table(formatted_data, colWidths=col_widths, repeatRows=1)
                    t.setStyle(TableStyle([
                        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDF2F7')),
                        ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#1A202C')),
                        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E0')),
                        ('TOPPADDING', (0, 0), (-1, -1), 1.8),
                        ('BOTTOMPADDING', (0, 0), (-1, -1), 1.8),
                        ('LEFTPADDING', (0, 0), (-1, -1), 3),
                        ('RIGHTPADDING', (0, 0), (-1, -1), 3),
                        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
                    ]))
                    story.append(t)
                    story.append(Spacer(1, 4))
        
        # Ensure page break after each front matter section
        if story and not isinstance(story[-1], PageBreak):
            story.append(PageBreak())

    return story


def build_pdf_story(chapter_dir, styles):
    story = []
    chapter_files = sorted([f for f in os.listdir(chapter_dir) if f.endswith('.md')])

    for cf in chapter_files:
        filepath = os.path.join(chapter_dir, cf)
        
        # Specialized handling for 00_front_matter.md
        if cf == '00_front_matter.md':
            fm_story = build_front_matter_story(filepath, styles)
            story.extend(fm_story)
            continue

        with open(filepath, 'r', encoding='utf-8') as f:
            content = f.read()

        # Pre-normalize content to isolate markdown structural markers
        content = re.sub(r'(\n|^)(#{1,4}\s+[^\n]+)', r'\n\n\2\n\n', content)
        content = re.sub(r'(\n|^)(!\[[^\n]+)', r'\n\n\2\n\n', content)
        content = re.sub(r'(\n|^)(<div\s+style=[^>]+>.*?</div>)', r'\n\n\2\n\n', content)
        content = re.sub(r'(\n|^)(<br\s*/?>)', r'\n\n\2\n\n', content)
        content = re.sub(r'(\n|^)(---\s*)(\n|$)', r'\n\n---\n\n', content)

        # Split content into markdown blocks by blank lines
        raw_blocks = content.split('\n\n')

        in_code_block = False
        code_lines = []

        for block in raw_blocks:
            stripped = block.strip()
            if not stripped:
                continue

            # Explicit page break marker
            if '<div style="page-break-after: always;"></div>' in stripped:
                if story and not isinstance(story[-1], PageBreak):
                    story.append(PageBreak())
                continue

            # Markdown thematic break / section divider - do not break page
            if stripped == '---':
                continue

            # Standalone line breaks
            if stripped in ['<br/>', '<br>']:
                story.append(Spacer(1, 4))
                continue

            # Code block handling
            if stripped.startswith('```') or in_code_block:
                lines = stripped.splitlines()
                for line in lines:
                    if line.strip().startswith('```'):
                        if in_code_block:
                            in_code_block = False
                            # Render accumulated code chunk
                            chunk_size = 50
                            for c_idx in range(0, len(code_lines), chunk_size):
                                chunk_text = ''.join(code_lines[c_idx:c_idx + chunk_size])
                                safe_code = html.escape(chunk_text)
                                p_code = Preformatted(safe_code, styles['CodeListing'])
                                code_table = Table([[p_code]], colWidths=[USABLE_WIDTH])
                                code_table.setStyle(TableStyle([
                                    ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F7FAFC')),
                                    ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E0')),
                                    ('TOPPADDING', (0, 0), (-1, -1), 2),
                                    ('BOTTOMPADDING', (0, 0), (-1, -1), 2),
                                    ('LEFTPADDING', (0, 0), (-1, -1), 4),
                                    ('RIGHTPADDING', (0, 0), (-1, -1), 4),
                                ]))
                                story.append(code_table)
                                story.append(Spacer(1, 2))
                            code_lines = []
                        else:
                            in_code_block = True
                            code_lines = []
                    else:
                        if in_code_block:
                            code_lines.append(line + '\n')
                continue

            # Markdown Image detection
            img_match = re.match(r'^!\[(.*?)\]\((.*?)\)$', stripped)
            if img_match:
                img_path = img_match.group(2).strip()
                if os.path.exists(img_path):
                    if 'banner' in img_path.lower():
                        w = 4.8 * inch
                        h = 4.8 * (193 / 940) * inch
                    elif 'crest' in img_path.lower():
                        w = 1.35 * inch
                        h = 1.35 * (225 / 240) * inch
                    else:
                        w = 4.5 * inch
                        h = 2.8 * inch
                    img_flowable = Image(img_path, width=w, height=h)
                    img_flowable.hAlign = 'CENTER'
                    story.append(Spacer(1, 4))
                    story.append(img_flowable)
                    story.append(Spacer(1, 4))
                continue

            # Markdown Table detection
            if stripped.startswith('|') and stripped.endswith('|'):
                table_lines = stripped.splitlines()
                table_rows = []
                for tl in table_lines:
                    tl_str = tl.strip()
                    if re.match(r'^\|[\s\-:]+(\|[\s\-:]+)+\|$', tl_str):
                        continue
                    if tl_str.startswith('|') and tl_str.endswith('|'):
                        cells = [c.strip() for c in tl_str.split('|')[1:-1]]
                        table_rows.append(cells)

                if table_rows:
                    col_count = len(table_rows[0])
                    col_width = USABLE_WIDTH / col_count
                    is_dense = col_count >= 5 or len(table_rows) >= 20
                    top_pad = 1.0 if is_dense else 2.0
                    bot_pad = 1.0 if is_dense else 2.0
                    formatted_table_data = []
                    for r_idx, row in enumerate(table_rows):
                        formatted_row = []
                        for c_idx, cell in enumerate(row):
                            if is_dense:
                                style_to_use = styles['CompactTableHeaderCell'] if r_idx == 0 else styles['CompactTableCell']
                            else:
                                style_to_use = styles['TableHeaderCell'] if r_idx == 0 else styles['TableCell']
                            clean_cell = sanitize_reportlab_xml(cell)
                            formatted_row.append(Paragraph(clean_cell, style_to_use))
                        formatted_table_data.append(formatted_row)

                    t = Table(formatted_table_data, colWidths=[col_width] * col_count, repeatRows=1)
                    t.setStyle(TableStyle([
                        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EDF2F7')),
                        ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#1A202C')),
                        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
                        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E0')),
                        ('TOPPADDING', (0, 0), (-1, -1), top_pad),
                        ('BOTTOMPADDING', (0, 0), (-1, -1), bot_pad),
                        ('LEFTPADDING', (0, 0), (-1, -1), 2.5),
                        ('RIGHTPADDING', (0, 0), (-1, -1), 2.5),
                        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
                    ]))
                    story.append(t)
                    story.append(Spacer(1, 3))
                continue

            # Captions
            if stripped.startswith('*Table') or stripped.startswith('*Figure'):
                clean_cap = sanitize_reportlab_xml(stripped.strip('*'))
                story.append(Paragraph(clean_cap, styles['TableCaption']))
                continue

            # Headings
            if re.match(r'^#\s+CHAPTER\s+\d+', stripped, re.IGNORECASE) or re.match(r'^#\s+APPENDIX\s+\d+', stripped, re.IGNORECASE):
                heading_text = sanitize_reportlab_xml(re.sub(r'^#\s+', '', stripped))
                story.append(Paragraph(f"<b>{heading_text}</b>", styles['AcademicChapterNumber']))
            elif stripped.startswith('# '):
                heading_text = sanitize_reportlab_xml(stripped[2:])
                story.append(Paragraph(f"<b>{heading_text}</b>", styles['AcademicChapterHeader']))
            elif stripped.startswith('## '):
                heading_text = sanitize_reportlab_xml(stripped[3:])
                story.append(Paragraph(f"<b>{heading_text}</b>", styles['AcademicSectionHeader']))
            elif stripped.startswith('### '):
                heading_text = sanitize_reportlab_xml(stripped[4:])
                story.append(Paragraph(f"<b>{heading_text}</b>", styles['AcademicSubSectionHeader']))
            elif stripped.startswith('$$') and stripped.endswith('$$'):
                eq_text = html.escape(stripped[2:-2].strip())
                story.append(Paragraph(f"[ {eq_text} ]", styles['EquationText']))
                story.append(Spacer(1, 3))
            elif stripped.startswith('* ') or stripped.startswith('- ') or re.match(r'^\d+\.\s', stripped):
                # Process list items within the block
                list_lines = stripped.splitlines()
                for ll in list_lines:
                    ll_str = ll.strip()
                    if not ll_str:
                        continue
                    if ll_str.startswith('* ') or ll_str.startswith('- '):
                        bullet_text = sanitize_reportlab_xml(ll_str[2:])
                        story.append(Paragraph(f"&bull; &#160; {bullet_text}", styles['AcademicBullet']))
                    elif re.match(r'^\d+\.\s', ll_str):
                        num_text = sanitize_reportlab_xml(ll_str)
                        story.append(Paragraph(num_text, styles['AcademicBullet']))
                    else:
                        clean_line = sanitize_reportlab_xml(ll_str)
                        story.append(Paragraph(clean_line, styles['AcademicBullet']))
            else:
                # Flowing paragraph: join lines within block with a single space
                clean_p = ' '.join(l.strip() for l in stripped.splitlines())
                clean_p = sanitize_reportlab_xml(clean_p)
                story.append(Paragraph(clean_p, styles['AcademicBody']))

        # Force page break between chapters
        if story and not isinstance(story[-1], PageBreak):
            story.append(PageBreak())

    return story


def sync_master_markdown(chapter_dir, output_md):
    """Concatenate all modular chapter files into the master Markdown report."""
    chapter_files = sorted([f for f in os.listdir(chapter_dir) if f.endswith('.md')])
    full_content = []
    for cf in chapter_files:
        filepath = os.path.join(chapter_dir, cf)
        with open(filepath, 'r', encoding='utf-8') as f:
            full_content.append(f.read().strip())
    
    master_text = "\n\n<div style=\"page-break-after: always;\"></div>\n\n---\n\n".join(full_content)
    with open(output_md, 'w', encoding='utf-8') as f:
        f.write(master_text + "\n")
    print(f"Master Markdown synchronized: {output_md} ({len(master_text.encode('utf-8')) / 1024:.1f} KB)")


def compile_academic_pdf():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    chapter_dir = os.path.join(base_dir, 'chapters')
    output_pdf = os.path.join(base_dir, 'MessMate_Project_Report_Final.pdf')
    output_md = os.path.join(base_dir, 'MessMate_Project_Report_Final.md')

    print(f"Compiling Academic Report PDF from chapters in: {chapter_dir}")
    print(f"Target Output PDF: {output_pdf}")

    styles = get_academic_styles()

    doc = SimpleDocTemplate(
        output_pdf,
        pagesize=A4,
        leftMargin=LEFT_MARGIN,
        rightMargin=RIGHT_MARGIN,
        topMargin=TOP_MARGIN,
        bottomMargin=BOTTOM_MARGIN
    )

    story = build_pdf_story(chapter_dir, styles)
    print(f"Generated {len(story)} flowable elements. Commencing two-pass rendering...")

    doc.build(story, canvasmaker=AcademicNumberedCanvas)

    print("=== PDF COMPILATION SUCCESSFUL ===")
    file_size_mb = os.path.getsize(output_pdf) / (1024 * 1024)
    print(f"File: {output_pdf}")
    print(f"Size: {file_size_mb:.2f} MB")

    # Synchronize Master Markdown
    sync_master_markdown(chapter_dir, output_md)


if __name__ == '__main__':
    compile_academic_pdf()
