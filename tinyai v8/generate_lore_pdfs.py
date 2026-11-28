"""
TinyAI Step 10: generate local FF6 lore PDFs with pure Python stdlib.

No downloads, no external PDF library.  The PDFs are simple but valid:
  * raw PDF object construction
  * built-in Helvetica font
  * compressed page content streams using zlib /FlateDecode

Output directory:
  pdfs/preloaded/

Run:
  python3 generate_lore_pdfs.py
"""

import os
import textwrap
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
PDF_ROOT = os.path.join(HERE, "pdfs")
PRELOADED = os.path.join(PDF_ROOT, "preloaded")
USER = os.path.join(PDF_ROOT, "user")
EXTRACTED = os.path.join(PDF_ROOT, "extracted")
MANIFEST = os.path.join(PDF_ROOT, "manifest.json")

PAGE_W, PAGE_H = 612, 792
LEFT, TOP = 54, 748
FONT_SIZE = 10
LEADING = 13
MAX_LINES = 52
WRAP = 86


LORE_DOCS = {
    "ff6_characters.pdf": {
        "title": "Final Fantasy VI Character Lore",
        "paragraphs": [
            "Terra Branford begins as a young woman controlled by imperial magic and a slave crown. She fears her own power, yet she learns that compassion can guide magic instead of fear.",
            "Terra is half human and half esper. Her story centers on identity, chosen family, and the courage to protect children after the world breaks.",
            "Locke Cole is a treasure hunter who rejects the word thief. He carries grief for Rachel, protects Celes with fierce loyalty, and hides sadness beneath charm.",
            "Celes Chere is a former imperial general infused with magic. She defects after seeing the Empire's cruelty, and her arc turns guilt into hope and leadership.",
            "Edgar Roni Figaro rules Figaro Castle with wit, machines, and diplomacy. His flirtation masks a careful monarch who shields his people through clever alliances.",
            "Sabin Rene Figaro left the throne to master martial arts. He values freedom, direct action, and brotherhood, and he balances Edgar's political restraint.",
            "Shadow is a mercenary followed by the dog Interceptor. His past as Clyde and his dreams of Baram reveal shame, abandonment, and a longing for redemption.",
            "Cyan Garamonde is a knight of Doma. Kefka's poison destroys his family and kingdom, leaving Cyan to struggle with grief, honor, and the will to live.",
            "Gau is a wild boy from the Veldt. His speech is simple, but his loyalty is strong, and his reunion with his father shows both comedy and heartbreak.",
            "Setzer Gabbiani is an airship gambler who once loved Daryl. His risk-taking becomes courage when he lets the Returners use the Falcon against despair.",
            "Mog is a moogle dancer from Narshe. He adds wonder and comic rhythm, but he also proves that even small allies can alter the course of war.",
            "Relm Arrowny is a young artist from Thamasa. Her sketches suggest magical talent, emotional honesty, and a hidden link to Shadow's broken family.",
            "Strago Magus is Relm's grandfather and a blue mage. He preserves old knowledge, fears failure, and still returns to fight after losing his way.",
            "Kefka Palazzo is the Empire's court mage and chief villain. His cruelty begins as mockery, grows into nihilism, and ends with a world ruled by despair.",
            "Gestahl is the emperor who weaponizes espers and magitek. He seeks conquest through stolen magic, but his ambition cannot control Kefka's madness.",
            "General Leo shows that honor can survive inside the Empire. His death teaches the party that decency without resistance is vulnerable to evil.",
            "The Returners are rebels rather than chosen heroes. Their strength comes from damaged people deciding that the world is still worth saving.",
            "Character bonds in Final Fantasy VI often form through rescue, shared grief, and trust earned slowly after betrayal or loss.",
        ],
    },
    "ff6_world_and_espers.pdf": {
        "title": "Final Fantasy VI World, Espers, and Magicite",
        "paragraphs": [
            "The World of Balance is a land of kingdoms, mines, deserts, and imperial factories. Technology rises while true magic is thought to be lost.",
            "Narshe is a cold mining city where a frozen esper is discovered. That discovery pulls Terra, Locke, and the Returners into open conflict with the Empire.",
            "Figaro Castle can burrow beneath the desert. Its machinery reflects Edgar's practical genius and the setting's mix of medieval rule and industrial craft.",
            "Doma is a proud kingdom destroyed by poison. Its fall marks one of the clearest signs that the Empire has abandoned honor for conquest.",
            "Vector is the imperial capital. Its factories and laboratories turn living espers into fuel for magitek armor and artificial magic.",
            "Magitek is technology powered by stolen magical energy. It lets soldiers use fire, ice, and lightning without understanding the beings harmed to create it.",
            "Espers are magical beings from another realm. Many distrust humans because the War of the Magi taught them that human ambition can twist magic into catastrophe.",
            "Magicite forms when an esper dies and leaves crystallized power behind. It teaches spells, but it also carries the sadness of a life converted into a tool.",
            "The sealed gate divides the human world from the esper world. Opening it releases old wounds as much as military advantage.",
            "The Warring Triad are ancient divine statues. Their balance restrains magical chaos until Kefka moves them and reshapes the planet.",
            "The Floating Continent is the Empire's stolen triumph. It gathers ancient power above the world and becomes the stage for betrayal and collapse.",
            "The World of Ruin is the broken aftermath of Kefka's victory. Continents shift, towns suffer, monsters roam, and hope becomes a deliberate choice.",
            "Kefka's tower rises as a monument to destruction. It is less a castle than a wound in the world, filled with machinery, magic, and mockery.",
            "The Falcon airship symbolizes renewal. Setzer's buried memories become motion again when the party chooses to fly despite loss.",
            "The opera house reveals the game's belief that performance can express truth. Celes sings a role, yet the moment exposes her real longing and fear.",
            "Thamasa hides descendants of the ancient mage warriors. Its secrecy shows how the War of the Magi left shame that survived for generations.",
            "Espers and humans are not simply tools and users. The story asks whether power can be shared without domination.",
            "The world changes from balance to ruin, but the central question remains the same: what gives people reason to keep living.",
        ],
    },
    "ff6_dialogue.pdf": {
        "title": "Final Fantasy VI Dialogue Patterns and Lore Notes",
        "paragraphs": [
            "Dialogue in Final Fantasy VI often pairs humor with grief. A light joke may appear beside a ruined town, a broken promise, or a memory of loss.",
            "Terra's lines often circle around feeling, fear, and belonging. She asks what love means because she wants proof that power has not made her a monster.",
            "Locke speaks with bravado and quick reassurance. Beneath the confidence, his promises to protect others reveal guilt and unfinished mourning.",
            "Celes speaks with discipline early on. As trust grows, her words become warmer, more vulnerable, and more willing to admit fear.",
            "Edgar uses courtly jokes and flirtation, but serious scenes reveal strategy, responsibility, and affection for Sabin and Figaro.",
            "Sabin speaks plainly and acts quickly. His dialogue favors loyalty, appetite, training, and direct encouragement over political nuance.",
            "Cyan's speech is formal and old-fashioned. His grief makes his words heavy, yet he slowly learns to speak with living friends again.",
            "Gau uses short, energetic phrases. His simple words often expose truths that more polished characters avoid saying directly.",
            "Setzer frames choices as wagers. When despair rises, his gambling language turns into a philosophy of motion and daring.",
            "Kefka's dialogue uses mockery, cruelty, and childish laughter. He treats suffering as a joke and later turns emptiness into doctrine.",
            "Gestahl speaks like an emperor and negotiator. His promises sound orderly, but his plans reduce espers and people to resources.",
            "Returner scenes often ask for trust before certainty. Characters join because someone chooses them, shelters them, or believes their pain matters.",
            "A typical Terra exchange begins with doubt, receives reassurance, and ends with a small decision to protect someone vulnerable.",
            "A typical Locke exchange begins with swagger, shifts toward apology or memory, and ends with a promise he hopes he can keep.",
            "A typical Celes exchange begins guarded, tests whether kindness is real, and then reveals a quiet need for hope.",
            "A typical Kefka exchange begins as a joke, becomes a threat, and ends by denying that life has meaning.",
            "Short original dialogue beat: Terra says she is afraid, and Locke answers that fear can still move toward kindness.",
            "Short original dialogue beat: Celes says the world is empty, and Cid tells her that one song can still hold a future.",
            "Short original dialogue beat: Edgar smiles like a king, while Sabin answers like a brother who remembers the same loss.",
            "Short original dialogue beat: Kefka laughs at hope, but the party answers by standing together without needing a perfect speech.",
        ],
    },
}


def ensure_dirs():
    for d in (PDF_ROOT, PRELOADED, USER, EXTRACTED):
        os.makedirs(d, exist_ok=True)


def pdf_escape(text):
    text = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    text = text.replace("\r", " ").replace("\n", " ")
    return text


def wrap_lines(title, paragraphs):
    # Add a period so text extraction treats the heading as its own sentence.
    lines = [title.rstrip(".") + ".", ""]
    for para in paragraphs:
        lines.extend(textwrap.wrap(para, width=WRAP, break_long_words=False,
                                   replace_whitespace=True))
        lines.append("")
    return lines


def page_chunks(lines):
    chunks = []
    cur = []
    for line in lines:
        cur.append(line)
        if len(cur) >= MAX_LINES:
            chunks.append(cur)
            cur = []
    if cur:
        chunks.append(cur)
    return chunks


def content_stream(lines):
    parts = ["BT", "/F1 %d Tf" % FONT_SIZE, "%d TL" % LEADING,
             "%d %d Td" % (LEFT, TOP)]
    for line in lines:
        if line:
            parts.append("(%s) Tj" % pdf_escape(line))
        parts.append("T*")
    parts.append("ET")
    raw = ("\n".join(parts) + "\n").encode("ascii")
    return zlib.compress(raw, level=9)


def build_pdf_bytes(title, paragraphs):
    lines = wrap_lines(title, paragraphs)
    pages = page_chunks(lines)
    objects = {}
    kids = []

    objects[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objects[3] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"

    next_obj = 4
    for pg in pages:
        page_obj = next_obj
        content_obj = next_obj + 1
        next_obj += 2
        kids.append(page_obj)
        comp = content_stream(pg)
        objects[page_obj] = (
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d %d] "
            "/Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>"
            % (PAGE_W, PAGE_H, content_obj)
        ).encode("ascii")
        objects[content_obj] = (b"<< /Length " + str(len(comp)).encode("ascii") +
                                b" /Filter /FlateDecode >>\nstream\n" + comp +
                                b"\nendstream")

    kids_s = " ".join("%d 0 R" % k for k in kids)
    objects[2] = ("<< /Type /Pages /Kids [%s] /Count %d >>" %
                  (kids_s, len(kids))).encode("ascii")

    out = bytearray()
    out.extend(b"%PDF-1.4\n% TinyAI offline lore PDF\n")
    offsets = {0: 0}
    for obj_num in sorted(objects):
        offsets[obj_num] = len(out)
        out.extend(("%d 0 obj\n" % obj_num).encode("ascii"))
        out.extend(objects[obj_num])
        out.extend(b"\nendobj\n")

    xref_at = len(out)
    max_obj = max(objects)
    out.extend(("xref\n0 %d\n" % (max_obj + 1)).encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for i in range(1, max_obj + 1):
        off = offsets.get(i, 0)
        out.extend(("%010d 00000 n \n" % off).encode("ascii"))
    out.extend(("trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" %
                (max_obj + 1, xref_at)).encode("ascii"))
    return bytes(out)


def generate_all(verbose=True):
    ensure_dirs()
    written = []
    for filename, doc in sorted(LORE_DOCS.items()):
        path = os.path.join(PRELOADED, filename)
        data = build_pdf_bytes(doc["title"], doc["paragraphs"])
        with open(path, "wb") as f:
            f.write(data)
        written.append(path)
        if verbose:
            print("[lore-pdf] wrote %-28s %7d bytes" % (filename, len(data)))
    return written


def main():
    generate_all(verbose=True)
    print("[lore-pdf] output directory: %s" % PRELOADED)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
