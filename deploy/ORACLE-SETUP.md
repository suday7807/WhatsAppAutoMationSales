# WA Outreach ko Oracle Cloud (free) par 24×7 chalana

Is guide ke baad tool ek free cloud server par hamesha chalega, aur aap use phone se `https://<aapka-ip>.sslip.io` par khologe. Laptop band ho tab bhi messages jaate rahenge.

**Laptop par kuch install nahi karna.** Docker sirf server par lagta hai, aur woh setup script khud install karega. Laptop par sirf Windows ke apne `ssh`, `scp` aur `tar` use honge.

---

## Step 1: Oracle Cloud account (ek baar)

1. https://www.oracle.com/cloud/free/ par **Start for free** dabao.
2. Details bharo. **Home region** apne paas wala chuno, jaise **India West (Mumbai)** ya **India South (Hyderabad)**. Region baad mein badal nahi sakte.
3. Card verification hoga. Thoda amount hold hota hai aur wapas aa jaata hai. **Always Free** resources ke paise nahi katte.

## Step 2: Server (VM) banao

1. Oracle console mein **Compute → Instances → Create instance** kholo.
2. **Image:** *Change image* mein **Canonical Ubuntu 24.04** chuno.
3. **Shape:** *Change shape* → **Ampere** → **VM.Standard.A1.Flex**. **2 OCPU** aur **12 GB memory** rakho (free limit ke andar hai).
4. **Networking:** default VCN theek hai. *Assign a public IPv4 address* **on** rehna chahiye.
5. **SSH keys:** **Save private key** dabake key file download karo, jaise `ssh-key-2026-11-25.key`. Ise sambhal ke rakho: iske bina server mein login nahi hoga.
6. **Create** dabao. 1-2 minute mein status **Running** ho jayega. Wahan **Public IP address** likha hoga, jaise `140.238.10.20`. Yeh note kar lo.

> Agar "Out of capacity" aaye, toh thodi der baad dobara try karo, ya *Availability domain* badal ke dekho. Free ARM servers kabhi-kabhi khatam ho jaate hain.

## Step 3: Ports 80/443 kholo (Oracle console mein)

1. Instance page par **Subnet** ke link par click karo, phir **Security Lists → Default Security List** kholo.
2. **Add Ingress Rules** dabao:
   - Source CIDR: `0.0.0.0/0`, IP Protocol: TCP, Destination port: `80`
   - Ek aur rule: same, port `443`
3. Save karo.

## Step 4: Laptop se code aur data pack karo

VS Code ke terminal mein, project folder ke andar:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\pack.ps1
```

Isse project folder mein `wa-outreach.tar.gz` banegi. Usme yeh hoga:
- tool ka code;
- aapke contacts, campaigns, demo kits aur screenshots.

WhatsApp ka login isme nahi jaata, use server par dobara link karna hai (Step 7). Sirf code bhejna ho toh `-NoData` lagao.

## Step 5: Server par upload karo aur login karo

Key file ko laptop par ek jagah rakho, jaise `C:\Users\<aap>\.ssh\oracle.key`. Phir **ek baar** uski permission theek karo, warna ssh "UNPROTECTED PRIVATE KEY" bolega:

```powershell
icacls "$env:USERPROFILE\.ssh\oracle.key" /inheritance:r /grant:r "$($env:USERNAME):R"
```

Upload karo (IP apna daalo):

```powershell
scp -i "$env:USERPROFILE\.ssh\oracle.key" wa-outreach.tar.gz ubuntu@140.238.10.20:~
```

Server mein login karo:

```powershell
ssh -i "$env:USERPROFILE\.ssh\oracle.key" ubuntu@140.238.10.20
```

## Step 6: Server par setup chalao

Server ke andar (ssh ke baad) yeh 2 commands chalao:

```bash
mkdir -p ~/wa-outreach && tar -xzf ~/wa-outreach.tar.gz -C ~/wa-outreach
bash ~/wa-outreach/deploy/setup-oracle.sh
```

Script yeh sab karegi:
- Docker install karegi;
- firewall kholegi;
- **panel ka password** poochegi (kam se kam 8 akshar, yaad rakhna);
- tool build karegi (pehli baar 5-10 minute lagte hain);
- aapka data restore karegi;
- tool start karegi.

Aakhir mein link dikhega, jaise:

```
Done. Open on your phone:  https://140-238-10-20.sslip.io
```

## Step 7: Phone se kholo aur WhatsApp link karo

1. Phone ke browser mein woh link kholo aur password daalo.
2. **Home screen app:**
   - Android Chrome: ⋮ → **Add to Home screen** (ya *Install app*).
   - iPhone Safari: Share → **Add to Home Screen**.
3. **WhatsApp** tab kholo aur **Connect WhatsApp** dabao. QR aane ka intezaar karo.
4. QR ke neeche **Link with phone number instead** dabao. Sending SIM wala number daal ke **Get code** dabao, 8 akshar ka code aayega.
5. Phone par WhatsApp kholo: **⋮ → Linked devices → Link a device → Link with phone number instead**, aur woh code daalo.
6. Status **Connected** dikhe, toh pehle 1 number ka test campaign chalao.

Mobile alerts (ntfy) bhi dobara set karo: **Overview → Mobile alerts → Save → Send test**.

**Laptop wala app band kar do**, warna dono jagah se messages jaayenge. Laptop ko WhatsApp se unlink bhi kar sakte ho: phone par **Linked devices** mein purana device hata do.

---

## Roz ka kaam

Kuch nahi. Server khud chalta rehta hai, crash ho toh khud restart hota hai, aur reboot ke baad bhi khud start hota hai.

## Update (naya code daalna)

Laptop par dobara `pack.ps1 -NoData` chalao, phir Step 5 (upload) aur Step 6 dobara karo. Server ka data aur WhatsApp login waise hi rahenge, sirf code badlega.

## Kuch dikkat ho toh

Server mein ssh karke:

```bash
cd ~/wa-outreach/deploy
sudo docker compose ps            # dono "running" hone chahiye
sudo docker compose logs -f app   # tool ke logs (Ctrl+C se bahar)
sudo docker compose restart app   # tool restart
```

- **Link nahi khul raha:** Step 3 ke ports check karo. Pehli baar HTTPS certificate banne mein 1-2 minute lagte hain.
- **Password bhool gaye:** `nano ~/wa-outreach/deploy/.env` mein `APP_PASSWORD` badlo, phir `sudo docker compose up -d` chalao.

## Backup

```bash
cd ~/wa-outreach/deploy
sudo docker compose exec app node /app/deploy/backup-db.mjs /data/db.sqlite /data/backup.sqlite
sudo docker compose cp app:/data/backup.sqlite ~/backup.sqlite
```

Laptop par laane ke liye: `scp -i <key> ubuntu@<ip>:~/backup.sqlite .`

## Dhyaan rakhne wali baatein

- Oracle kabhi-kabhi bilkul **idle** free servers wapas le leta hai. WhatsApp chalne se server active rehta hai. Pakka bachane ke liye account ko **Pay As You Go** mein upgrade kar sakte ho: free limit ke andar rahoge toh tab bhi paise nahi lagenge.
- Cloud server ke IP se WhatsApp bhejna ghar ke internet se thoda zyada risky hai. Shuru mein **daily limit kam** rakho (20-25/din) aur dheere-dheere badhao.
