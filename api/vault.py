"""Chiffrement des sauvegardes : AES-256-GCM, avec une clé tirée du mot de passe (scrypt).
Le fichier est traité par blocs de 1 Mo. Chaque bloc est authentifié, numéroté, et le dernier est marqué : un fichier modifié,
réordonné ou coupé est refusé. Le mot de passe n'est enregistré nulle part : s'il est perdu, la sauvegarde est illisible."""
import hashlib
import secrets

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC, BLOCK, TAG = b"RETSCAN1", 2 ** 20, 16


class BadBackup(Exception):
    """Mot de passe faux, ou fichier abîmé : les deux cas ne se distinguent pas."""


def _cipher(password, salt):
    return AESGCM(hashlib.scrypt(password.encode(), salt=salt, n=2 ** 15, r=8, p=1, maxmem=2 ** 26, dklen=32))


def _run(src, dst, size, prefix, work):
    block, i = src.read(size), 0
    while True:
        after = src.read(size)
        dst.write(work(prefix + i.to_bytes(4, "big") + (b"\0" if after else b"\1"), block, MAGIC))
        if not after:
            return
        block, i = after, i + 1


def encrypt(src, dst, password):
    salt, prefix = secrets.token_bytes(16), secrets.token_bytes(7)
    dst.write(MAGIC + salt + prefix)
    _run(src, dst, BLOCK, prefix, _cipher(password, salt).encrypt)


def decrypt(src, dst, password):
    head = src.read(len(MAGIC) + 23)
    if len(head) < len(MAGIC) + 23 or not head.startswith(MAGIC):
        raise BadBackup
    head = head[len(MAGIC):]
    try:
        _run(src, dst, BLOCK + TAG, head[16:], _cipher(password, head[:16]).decrypt)
    except InvalidTag:
        raise BadBackup
