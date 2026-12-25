import { describe, expect, it } from 'vitest';

import { decodeEntities, redactText, redactTitle, shorten } from '../src/redact.js';

describe('redaction', () => {
    it('drops sentences with contact details', () => {
        expect(redactText('We need vans. Contact Jane Smith on 01632 960001. Ten vans in total.')).toBe('We need vans. Ten vans in total.');
        expect(redactText('Bids by post.\nEmail jane.smith@example.gov.uk\nStart in May.')).toBe('Bids by post. Start in May.');
        expect(redactText('Lead: Dr. Jane Smith. Start in May.')).not.toMatch(/Smith/);
        expect(redactText('Please contact: Jane Smith')).toBe('');
        expect(redactText('Ring +44 (0)1632 960 001 now. Fine.')).toBe('Fine.');
    });
    it('keeps ordinary numbers, dates and references', () => {
        const text = 'Contract 2026-2030 worth £1,250,000. Reference C-000123-2026. 34,000 tonnes from 01/04/2027 to 31/03/2030.';
        expect(redactText(text)).toBe(text);
    });
    it('cuts personal parts out of a title', () => {
        expect(redactTitle('Placement for Mr John Smith 2026')).toBe('Placement for [removed] 2026');
        for (const title of ['QBE129 09:00 2026-12-15 Red Lodge to Bury', 'QIP493 0900 2026-12-14 Ipswich', 'Works 01.04.2027-31.03.2030', 'Legal Services Call Off Contract', '24/7 Advice and Call-Out Support']) expect(redactTitle(title)).toBe(title);
        expect(redactTitle('Van hire 01632 960001')).toBe('Van hire [removed]');
        expect(redactTitle('Vans &  drivers')).toBe('Vans & drivers');
    });
    it('drops a line that is only a name next to a removed phone or email line', () => {
        expect(redactText('Ten vans.\nFor questions please write to:\nZelda Quillfeather\n01632 960001\nz.quill@example.gov.uk\nStart in May.')).toBe('Ten vans. For questions please write to: Start in May.');
        expect(redactText('Ten vans.\r\nz.quill@example.gov.uk\r\n \r\nZelda Anne Quillfeather\r\nStart in May.')).toBe('Ten vans. Start in May.');
        expect(redactText('Ten vans.<br>Zelda O&apos;Quill<br/>Tel 01632 960001')).toBe('Ten vans.');
        expect(redactText('Ten vans.\nZELDA QUILLFEATHER,\n01632 960001')).toBe('Ten vans.');
    });
    it('keeps headings far from a removed line, and longer lines next to one', () => {
        expect(redactText('Vehicle Hire\nTen vans are needed.\nQuestions by post.\n01632 960001')).toBe('Vehicle Hire Ten vans are needed. Questions by post.');
        expect(redactText('Vehicle Hire Services\nTen vans.')).toBe('Vehicle Hire Services Ten vans.');
        expect(redactText('Vehicle Hire. Ring 01632 960001.')).toBe('Vehicle Hire.');
        expect(redactText('Ten new vans\n01632 960001\nStart in May')).toBe('Ten new vans Start in May');
    });
    it('turns HTML codes into characters', () => {
        expect(decodeEntities('&apos;&amp;&quot;&lt;&gt;&#39;&#x27;&#163;&nbsp;&unknown;&#0;&#xD800;')).toBe('\'&"<>\'\'£ &unknown;&#0;&#xD800;');
        expect(decodeEntities('&amp;lt;')).toBe('&lt;');
        expect(redactText('The council&apos;s R&amp;D van, &lt;5 tonnes and &gt;3 seats.')).toBe("The council's R&D van, <5 tonnes and >3 seats.");
        expect(redactText('&lt;p&gt;Ten vans.&lt;/p&gt;')).toBe('Ten vans.');
        expect(redactTitle('Children&#39;s Homes &amp; Care')).toBe("Children's Homes & Care");
    });
    it('still finds contact details written with HTML codes', () => {
        expect(redactText('Ten vans. Write to z.quill&#64;example.gov.uk today.')).toBe('Ten vans.');
        expect(redactTitle('Vans z.quill&#64;example.gov.uk')).toBe('Vans [removed]');
    });
    it('shortens between words', () => {
        expect(shorten('alpha beta gamma', 12)).toEqual({ text: 'alpha beta…', shortened: true });
        expect(shorten('alpha', 12)).toEqual({ text: 'alpha', shortened: false });
    });
});
