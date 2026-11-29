# Tomkay şifreleme protokolü v1

Anahtarlar (her cihaz): Ed25519 (kimlik imzası) + X25519 (şifreleme). Özel anahtarlar cihazdan çıkmaz
(Android Keystore / Windows DPAPI).

Kimlik: id = sha256("tomkay:phone:" + yalnızca_rakamlar(telefon)) ilk 24 hex. Sunucu telefon numarasını görmez.
Giriş: sunucu rastgele nonce yollar, istemci Ed25519 ile imzalar (parola yok).

Mesaj (gönderen S → alıcı R):
  eph = yeni X25519 çifti
  ikm = X25519(eph.priv, R.x) || X25519(S.x.priv, R.x)
  key = HKDF-SHA256(ikm, salt = eph.pub || R.x, info = "tomkay-v1-msg", 32 bayt)
  ct  = ChaCha20-Poly1305(key, nonce12 rastgele, AAD = "S.id|R.id|" || eph.pub) → şifreli_metin || etiket(16)
  zarf = { v:1, eph, n, ct }  (base64)
Grup: her üyeye ayrı zarf (fan-out); düz metin içinde gid, grup adı ve üye listesi bulunur.
Güvenlik kodu: id'ye göre sıralı iki tarafın (id, edPub, xPub) bilgisinin SHA-256'sı → 12 x 5 hane.
  İki kişi bu kodu yüz yüze/telefonla karşılaştırırsa sunucu araya giremez.

Sunucunun gördüğü: kim kime yazdı, ne zaman, zarf boyutu, çevrimiçi durumu. İçeriği göremez.

Sınırlar (v1): ileri gizlilik (forward secrecy) kısmi: eph anahtarı tek kullanımlık, ama uzun ömürlü X25519
anahtarı ele geçirilirse eski mesajlar çözülebilir. Double Ratchet (libsignal) sonraki sürümde.
