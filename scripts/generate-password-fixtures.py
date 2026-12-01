"""Generate synthetic password fixtures with independent Python implementations.

Run generate-converter-fixtures.mjs first, then run in a Python environment with
msoffcrypto-tool and pypdf[crypto] installed. Use --pdf-protection-only to update
only the PDF encryption metadata and signature fixtures. Use --large-office-output
PATH to write a large Agile DOCX regression fixture outside the repository fixtures.
"""
import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from shutil import copyfile
from struct import pack, unpack, unpack_from
from io import BytesIO
from zipfile import ZipFile, ZIP_STORED

from pypdf import PdfWriter
from pypdf.constants import UserAccessPermissions
from pypdf.generic import ArrayObject, ByteStringObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject, TextStringObject

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "packages/converter-client/test/fixtures/password"


def encrypt_office_fixture(plain, target, password, padding):
    import msoffcrypto

    source = BytesIO(plain.read_bytes())
    # The CFB writer requires the encrypted payload to use regular sectors.
    with ZipFile(source, "a") as archive:
        archive.writestr("filens-test-padding.txt", padding, compress_type=ZIP_STORED)
    source.seek(0)
    with target.open("wb") as output:
        msoffcrypto.OfficeFile(source).encrypt(password, output)


def generate_office():
    import olefile

    for folder, extension in [("doc", "docx"), ("xls", "xlsx"), ("ppt", "pptx")]:
        plain = ROOT / f"examples/converter/fixtures/{folder}/sample.{extension}"
        encrypt_office_fixture(plain, DEST / f"agile.{extension}", " filens 密码🔐 ", b"Synthetic test padding.\n" * 400)

    copyfile(DEST / "agile.docx", DEST / "tampered.docx")
    with olefile.OleFileIO(DEST / "tampered.docx", write_mode=True) as file:
        encrypted = bytearray(file.openstream("EncryptedPackage").read())
        encrypted[-1] ^= 1
        file.write_stream("EncryptedPackage", bytes(encrypted))


def generate_document(target, password, padding):
    plain = ROOT / "examples/converter/fixtures/doc/sample.docx"
    encrypt_office_fixture(plain, target, password, padding)


def generate_large_office(target):
    generate_document(target, " filens 密码🔐 ", b"p" * (32 << 20))
    # msoffcrypto 6.1 can write one extra FAT sector ID after the used DIFAT entries.
    with target.open("r+b") as file:
        header = file.read(512)
        fat_count = unpack_from("<I", header, 44)[0]
        sector = unpack_from("<I", header, 68)[0]
        remaining = fat_count - 109
        assert remaining > 0
        while remaining >= 127:
            file.seek((sector + 1) * 512 + 508)
            sector = unpack("<I", file.read(4))[0]
            remaining -= 127
        file.seek((sector + 1) * 512 + remaining * 4)
        file.write(pack("<I", 0xffffffff))


def create_pdf(text: bytes, pages: int = 1) -> PdfWriter:
    writer = PdfWriter()
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
    reference = writer._add_object(font)
    for _ in range(pages):
        page = writer.add_blank_page(width=400, height=300)
        page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): reference})})
        stream = DecodedStreamObject()
        stream.set_data(b"BT /F1 20 Tf 40 200 Td (" + text + b") Tj ET")
        page[NameObject("/Contents")] = writer._add_object(stream)
    return writer


def generate_encrypted_pdfs():
    writer = create_pdf(b"Password protected PDF")
    writer.encrypt("test123", algorithm="AES-256")
    writer.write(DEST / "encrypted.pdf")

    writer = create_pdf(b"Permission restricted PDF")
    writer.pdf_header = "%PDF-1.6"
    attachment = BytesIO()
    create_pdf(b"Permission restricted attachment").write(attachment)
    writer.add_attachment("private-notes.pdf", attachment.getvalue())
    writer.encrypt("", "fixture-owner", permissions_flag=UserAccessPermissions.from_dict({"print": True}), algorithm="AES-128")
    writer.write(DEST / "permissions-only.pdf")

    writer = create_pdf(b"Permission restricted search page", pages=12)
    writer.pdf_header = "%PDF-1.6"
    writer.encrypt("", "fixture-owner", permissions_flag=UserAccessPermissions.from_dict({"print": True}), algorithm="AES-128")
    writer.write(DEST / "permission-search.pdf")


def generate_pdf_protection():
    for name, key, value in [
        ("damaged-encryption.pdf", "/O", ByteStringObject(b"")),
        ("unsupported-encryption.pdf", "/V", NumberObject(3)),
        ("certificate-handler.pdf", "/Filter", NameObject("/Adobe.PubSec")),
        ("drm-handler.pdf", "/Filter", NameObject("/EBX_HANDLER")),
    ]:
        writer = create_pdf(b"Synthetic PDF encryption fixture")
        writer.pdf_header = "%PDF-1.7"
        writer.encrypt("test123", algorithm="AES-256")
        writer._encrypt_entry[NameObject(key)] = value
        writer.write(DEST / name)
    generate_signed_pdf()


def generate_signed_pdf():
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives.serialization import pkcs7

    writer = create_pdf(b"Digitally signed PDF fixture")
    writer.pdf_header = "%PDF-1.7"
    page = writer.pages[0]
    placeholder = b"\0" * 2048
    numbers = [0, 1111111111, 2222222222, 3333333333]
    signature = writer._add_object(DictionaryObject({
        NameObject("/Type"): NameObject("/Sig"),
        NameObject("/Filter"): NameObject("/Adobe.PPKLite"),
        NameObject("/SubFilter"): NameObject("/adbe.pkcs7.detached"),
        NameObject("/ByteRange"): ArrayObject([NumberObject(number) for number in numbers]),
        NameObject("/Contents"): ByteStringObject(placeholder),
    }))
    widget = writer._add_object(DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/Widget"),
        NameObject("/FT"): NameObject("/Sig"),
        NameObject("/T"): TextStringObject("Fixture signature"),
        NameObject("/V"): signature,
        NameObject("/Rect"): ArrayObject([NumberObject(0) for _ in range(4)]),
        NameObject("/P"): page.indirect_reference,
    }))
    page[NameObject("/Annots")] = ArrayObject([widget])
    writer.root_object[NameObject("/AcroForm")] = DictionaryObject({
        NameObject("/Fields"): ArrayObject([widget]), NameObject("/SigFlags"): NumberObject(3),
    })
    output = BytesIO()
    writer.write(output)
    pdf = output.getvalue()
    contents = b"<" + placeholder.hex().encode() + b">"
    start = pdf.index(contents)
    end = start + len(contents)
    byte_range = b" 0 %010d %010d %010d" % (start, end, len(pdf) - end)
    expected_range = b" 0 1111111111 2222222222 3333333333"
    assert pdf.count(expected_range) == 1 and len(byte_range) == len(expected_range)
    pdf = pdf.replace(expected_range, byte_range, 1)

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "FiLens test signer")])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=3650))
            .sign(key, hashes.SHA256()))
    signed = (pkcs7.PKCS7SignatureBuilder().set_data(pdf[:start] + pdf[end:])
              .add_signer(cert, key, hashes.SHA256()).sign(serialization.Encoding.DER,
                  [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary]))
    assert len(signed) <= len(placeholder)
    (DEST / "signed.pdf").write_bytes(pdf[:start + 1] + signed.ljust(len(placeholder), b"\0").hex().encode() + pdf[end - 1:])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--pdf-protection-only", action="store_true")
    mode.add_argument("--empty-office-only", action="store_true")
    mode.add_argument("--large-office-output", type=Path)
    args = parser.parse_args()
    DEST.mkdir(parents=True, exist_ok=True)
    if args.large_office_output:
        args.large_office_output.parent.mkdir(parents=True, exist_ok=True)
        generate_large_office(args.large_office_output)
    elif args.pdf_protection_only:
        generate_pdf_protection()
    else:
        generate_document(DEST / "empty-agile.docx", "", b"Synthetic test padding.\n" * 400)
        if not args.empty_office_only:
            generate_office()
            generate_encrypted_pdfs()
            generate_pdf_protection()
