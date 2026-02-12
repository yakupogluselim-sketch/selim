**PR Başlığı:** feat(subscriptions): abonelik ve faturalama altyapısı (stubs)  

**Açıklama:**
- Backend tarafına abonelik/faturalama modelleri, API rotaları ve webhook stub'ları eklendi. Gerçek ödeme sağlayıcı entegrasyonu (Iyzico) için güvenli stub'lar ve dev-safe fallbacks bırakıldı — canlı anahtarlar eklendikten sonra tam entegrasyon yapılacak.
- Sunucu tarafı yazma işlemleri için abonelik denetimi middleware'i eklendi ve `ENFORCE_SUBSCRIPTIONS` ile env üzerinden kontrol edilebilir hale getirildi.
- Prisma şeması güncellendi, client yeniden üretildi ve seed script ile varsayılan planlar eklendi.
- E2E için PowerShell test script'leri (`backend/scripts/*.ps1`) eklendi/ güncellendi; smoke test başarıyla çalıştı.
- Lokal kolay push için `backend/scripts/commit-and-push.ps1` eklendi.

**Değişiklikler (özet):**
- `prisma/schema.prisma` — abonelik/fatura modelleri eklendi
- `src/routes/subscriptions.js`, `src/routes/webhooks.js` — yeni rota ve webhook
- `src/middleware/subscription.js` — `requireActiveSubscription`
- `src/lib/payment.js`, `src/lib/mail.js` — provider/mail stub yardımcıları
- `backend/scripts/seed-default-plans.js`, `backend/scripts/*.ps1` — seed ve test script'leri
- `backend/scripts/commit-and-push.ps1` — yerel branch/commit/push yardımcı script

**Test adımları (PR inceleyiciler için kısa rehber):**
1. Ortam değişkenlerini ayarla (örnek):
```
# proje kökünde .env
ENFORCE_SUBSCRIPTIONS=true
IYZICO_API_KEY= # isteğe bağlı
IYZICO_API_SECRET=
IYZICO_WEBHOOK_SECRET=
SENDGRID_API_KEY=
MAIL_FROM=dev@local.test
```
2. Prisma client üret:
```
cd backend
npx prisma generate
npx prisma db push
node scripts/seed-default-plans.js
```
3. Sunucuyu başlat ve smoke test çalıştır:
```
# projeden
npm run dev
# farklı bir PowerShell penceresinde:
.\backend\scripts\smoke-test.ps1
```
4. Abonelik akışı testi (simülasyon): `scripts/test-activate-subscription.ps1` çalıştırarak webhook simülasyonu ile aboneliği aktif et.

**Review checklist (kontrol listesi):**
- [ ] Prisma şema ve migration uyumluluğu onaylandı
- [ ] Webhook signature doğrulaması güvenli ve raw-body ile çalışıyor
- [ ] `ENFORCE_SUBSCRIPTIONS` toggle beklendiği gibi davranıyor
- [ ] Smoke test ve subscription testleri başarılı
- [ ] Gizli anahtarlar `.env` / CI secrets olarak tanımlanacak (kod içine gömülmemeli)
- [ ] Mail/sendgrid davranışı (stub vs prod) gözden geçirildi

**PR comment / merge notları:**
- Bu PR, ödeme sağlayıcısı anahtarları olmadan çalışır (stublar). Gerçek sağlayıcıyla test yapılmadan merge edilse bile mevcut davranış dev ortamı etkilememeli ancak `ENFORCE_SUBSCRIPTIONS` dikkatle ayarlanmalı.
- Merge sonrası CI/infra: eğer CI migration çalıştırıyorsa `prisma migrate` adımı eklenmeli veya DB push stratejisi gözden geçirilmeli.

**Önerilen gözden geçiriciler (roller):**
- 1x Backend geliştirici (API/Prisma bilgisi)
- 1x Güvenlik/DevOps (webhook secret, CI secrets, deploy riskleri)
- 1x QA (smoke & subscription testlerini çalıştırıp doğrulama)

---

Kopyalamak için hazır. Yerel `git` kullanarak branch oluşturup push etmediğim için, istersen komutları ben buradan çalıştırmayı tekrar deneyebilirim — fakat çalıştırdığım ortamda `git` bulunmuyor. Sen çalışma ortamında aşağıdaki komutları çalıştırabilirsin:
```
git checkout -b feature/subscriptions-billing
git add .
git commit -m "feat(subscriptions): add billing models, routes, webhook, enforcement middleware and tests"
git push -u origin feature/subscriptions-billing
```
