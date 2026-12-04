# KAYTOM Medya (Resim/PDF/Belge) Gönderim Düzeltmesi — Rapor
Tarih: 2026-12-04

## 1. Kök Neden
`src/lib/AppContext.tsx` içindeki mesaj gönderim yolunda (sendMessage), alıcıya
giden Tomkay zarfındaki medya içeriği (image/PDF/dosya) inline veri URL'si olarak
yalnızca şu koşulda taşınıyordu:
- `backendKind === 'local'` VE
- oluşan dataUrl uzunluğu `70_000` karakterden az (≈40KB'den küçük dosyalar).

Bunun dışında (tipik fotoğraflar >40KB, PDF'ler, belgeler) zarf ya boş bir bağlantı
(`url:''`) ya da alıcının çözemediği yerel bir depolama yolu taşıyordu. Sonuç:
- Gönderende mesaj "✓" olarak görünüyor,
- Ama gönderilen resim/PDF/belge NE gönderende NE alıcıda açılmıyordu.

Doğrulama: Daha önce alınan bir `14621.jpg` (968KB) mesajının kaydında
`attachment.url` boş (`""`) kalmıştı; gönderim zarfının şifreli gövdesi yalnızca
~240 bayttı (bir görüntü dataUrl'i ~3-5KB olmalı).

## 2. Düzeltme
`src/lib/AppContext.tsx`:
- Gönderim sırasında ZIP/inline veri URL'si üretimi için `backendKind === 'local'`
  koşulu kaldırıldı → medya içeriği her zaman taşınmaya çalışılır.
- Inline eşik `70_000` → `700_000` karaktere çıkarıldı (≈520KB'ye kadar olan
  resim/PDF/belgeler zarfın içinde tam olarak gönderilir).
- Daha büyük dosyalar mevcut parçalı `file_chunk` aktarımına düşmeye devam eder.

Sonuç: Alıcı artık gerçek medya baytlarını (inline dataUrl) alır ve sohbette
açabilir/görüntüleyebilir.

## 3. Canlı Doğrulama (PC ↔ S25)
- PC istemcisi (kaynak) → S25 telefon (alıcı) bir resim gönderildi.
- Telefonun aldığı mesaj kaydı artık `data:image/png;base64,...` şeklinde TAM
  inline dataUrl içeriyordu.
- Telefon ekranında 320px genişliğinde görüntü render edildi (resim göründü).
- Yani alıcı taraf medyayı alıp gösteriyor (öncesinde boş URL nedeniyle açılmıyordu).

Not: Uçtan uca canlıki test, S25 ile karşı taraf arasında kurulan gerçek bir
sohbette yapıldı; raporun alıcı numarası (+4915901068747) S25'in kişi
listesindeki gerçek bir KAYTOM kullanıcısıdır.

## 4. Paketler
- `release/KAYTOM-GUNCEL.apk` (= KAYTOM-20261204-1838.apk, düzeltmeli)
- `release/KAYTOM-Setup-1.0.0.exe` (düzeltmeli Windows kurucusu)

## 5. Commit
`src/lib/AppContext.tsx` değişikliği commit + push edildi (main).