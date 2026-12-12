"""Real ID-token checks with a made-up key: a server clock a few seconds behind Google must still accept a fresh sign-in."""
import datetime as dt
import logging
import time

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from google.auth import crypt, jwt
from google.oauth2 import id_token

from app import accounts

CLIENT = "test-client.apps.googleusercontent.com"


@pytest.fixture(scope="module")
def keys():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test")])
    now = dt.datetime.now(dt.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(1).not_valid_before(now - dt.timedelta(days=1)).not_valid_after(now + dt.timedelta(days=1))
            .sign(key, hashes.SHA256()))
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                            serialization.NoEncryption())
    return crypt.RSASigner.from_string(pem, "k1"), {"k1": cert.public_bytes(serialization.Encoding.PEM).decode()}


@pytest.fixture
def check(keys, monkeypatch):
    signer, certs = keys
    monkeypatch.setattr(id_token, "_fetch_certs", lambda *_: certs)

    def run(issued_in: int = 0, audience: str = CLIENT, lasts: int = 3600):
        iat = int(time.time()) + issued_in
        token = jwt.encode(signer, {"iss": "https://accounts.google.com", "sub": "123", "aud": audience,
                                    "iat": iat, "exp": iat + lasts}).decode()
        return accounts._verify_google(token, CLIENT), token
    return run


def test_server_clock_a_few_seconds_behind_google(check):
    assert check(issued_in=5)[0]["sub"] == "123"


@pytest.mark.parametrize("bad", [{"issued_in": 60}, {"issued_in": -7200}, {"audience": "someone-else"}])
def test_still_refused(check, bad):
    assert check(**bad)[0] is None


def test_log_names_the_error_type_only(check, caplog):
    with caplog.at_level(logging.WARNING):
        _, token = check(audience="someone-else")
    assert "Google sign-in refused" in caplog.text
    assert token not in caplog.text and "someone-else" not in caplog.text
