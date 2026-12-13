# #1428 DR on an external SSD: capture the backup off the root SSD

Status: **prepared, owner-run**. Product Owner decision 2026-12-12: the DR #1428 backup is written to an external SSD or another independent local medium instead of the root SSD, which stays at its 20 GiB reserve. Nothing in this document has run on the Raspberry Pi yet.

This changes only **where leaf A writes its bundle**. Key custody (B), the off-device copy (C, #1631) and the isolated restore (D, #1632) stay as in [`dr-1428-owner-checklist.md`](dr-1428-owner-checklist.md). #1428 passes only after D.

## Why

| Fact (read-only, 2026-12-12)            | Value                                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| Root SSD free                           | 21.39 GiB; the reserve is 20 GiB                                                             |
| `backup.start` on the root SSD needs    | ≥ 28 GiB free (8 GiB bundle cap + 20 GiB reserve), Broker 1.19.0 and the backup tool itself  |
| DR-A on the Pi                          | installed: unit loaded, config present, no bundle yet, timer not installed (`backup.health`) |
| PostgreSQL cluster                      | 34.8 GB, growing about 0.15 GiB a day (`telemetry.storage-report`, 75 h span)                |
| Measured dump ratio (2026-10-30, #1428) | 19 GB database → 1.18 GB `pg_dump -Fc -Z 3` archive                                          |

The backup tool already writes the encrypted stream straight into its output directory. The PostgreSQL dump comes through `docker exec` stdout, and the SQLite stores are captured in memory. So with the output directory on another medium, the root SSD receives only kilobytes (state and metrics). Its capacity check applies to the file system of the output directory.

## Media

| Item                       | Size                                 | Why                                                                                                                                                                                     |
| -------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **E. Capture SSD** (new)   | **≥ 128 GB** (minimum 64 GB)         | Each run needs 28 GiB free on it (bundle cap + reserve). The expected bundle is about 3–4 GB today (dump ≈ 2.2 GB + objects ≤ 1 GiB). 128 GB keeps several bundles and years of growth. |
| **A. Custody SSD** (#1631) | **≥ 128 GB**                         | The off-device copy must keep ≥ 20 GiB free after the copy (inventory v2). It must be a **different physical disk** from E: the copy tool refuses the same disk.                        |
| **B. Key stick** or paper  | any                                  | The key never goes on E or A.                                                                                                                                                           |
| **C. Restore host**        | spare Raspberry Pi (arm64), ≥ 128 GB | The restored PostgreSQL is about as large as the live one (34.8 GB with indexes) plus volumes.                                                                                          |

Use an SSD with its own power supply or a powered USB hub, or check `dmesg` for undervoltage after attaching it: a Raspberry Pi 5 limits bus power on USB.

E stays attached for scheduled backups. A is attached only for the copy and is stored apart from the Pi. With one SSD only, E can serve as the first restore source for D, but C (an independent copy) then still needs a second medium or an independent LAN host (`independent_host`).

## Procedure

### 1. Prepare the capture SSD (owner, sudo; erases the new SSD only)

```bash
lsblk -o NAME,SIZE,MODEL,FSTYPE,LABEL,MOUNTPOINT     # the new disk is NOT sda (the root SSD)
sudo parted /dev/sdX --script mklabel gpt mkpart nexolab-dr-capture ext4 1MiB 100%
sudo mkfs.ext4 -L nexolab-dr-capture /dev/sdX1
sudo find /var/backups/nexolab/dr -mindepth 1 | head  # must print nothing: the mount hides what is there
UUID=$(sudo blkid -s UUID -o value /dev/sdX1)
echo "UUID=$UUID /var/backups/nexolab/dr ext4 nodev,nosuid,noexec,nofail,x-systemd.device-timeout=10s 0 2" | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount /var/backups/nexolab/dr
sudo chown root:root /var/backups/nexolab/dr && sudo chmod 0700 /var/backups/nexolab/dr
findmnt /var/backups/nexolab/dr                      # SOURCE is /dev/sdX1, not /dev/sda2
```

`nofail` and the short device timeout keep the Pi booting offline without the SSD. Step 2 makes sure that a missing SSD fails the backup instead of writing into the root SSD.

### 2. Require the mount in the backup unit (owner, sudo)

```bash
sudo install -o root -g root -m 0644 docs/operations/dr-external-capture/20-external-capture.conf \
     /etc/systemd/system/nexolab-dr-backup.service.d/20-external-capture.conf
sudo systemctl daemon-reload
systemctl show nexolab-dr-backup.service -p RequiresMountsFor   # contains /var/backups/nexolab/dr
sudo python3 -I -B /usr/local/lib/nexolab-dr/nexolab-dr-scheduled-backup.py --config /etc/nexolab/dr-backup.json --plan
```

Expected: `PLAN_OK` with `free_bytes` of the capture SSD. The existing `10-site.conf` already allows writing to `/var/backups/nexolab/dr`.

### 3. Operator Broker 1.20.0 (owner, sudo; once)

Broker 1.19.0 checks 28 GiB on the root SSD before `backup.start`. Version 1.20.0 checks where the bundle goes:

- **On an external mount** (another file system than `/`), it requires all three:
  - ≥ 28 GiB free on that medium;
  - ≥ 20 GiB free on the root SSD;
  - the unit requiring the mount (step 2).
- **On the root SSD**, the rule is unchanged: ≥ 28 GiB free there.

`backup.health` adds `backup_dir_external_mount` and `backup_dir_free_gib`; `free_gib` stays the root SSD. The agent stages the pinned installer from merged `main` and gives the owner its path and checksum. The installer keeps the previous version for rollback.

### 4. First backup (owner approval → agent through the broker)

```bash
sudo python3 -I /usr/local/lib/nexolab-operator/nexolab-operator-broker.py approve --op backup.start --ttl-minutes 120 --reason "#1428 first DR-A backup to the external capture SSD"
```

The agent records the baseline, runs `backup.start` and follows `backup.health` and `logs.unit`. Then it records the same metrics during and after the run, as in [`dr-site-activation-1428.md`](dr-site-activation-1428.md) step 6. No container is stopped.

### 5. Then B, C, D

Follow [`dr-1428-owner-checklist.md`](dr-1428-owner-checklist.md):

- **B (key custody):** unchanged.
- **C (off-device copy):** the source bundle is on the capture SSD: `BUNDLE=$(ls -1 /var/backups/nexolab/dr/nexolab-dr-*.nxs | sort | tail -n 1)`, destination SSD A.
- **D (isolated restore):** restores from A.

## Rollback

```bash
sudo rm -f /etc/systemd/system/nexolab-dr-backup.service.d/20-external-capture.conf
sudo systemctl daemon-reload
sudo umount /var/backups/nexolab/dr     # then remove the line from /etc/fstab
```

The rollback deletes no bundle, receipt, key or production data. The SSD keeps its bundles.

## Root SSD after this change

| Work                                           | Needs on the root SSD                                                                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| DR capture (A2, and before each window)        | the 20 GiB reserve only; the bundle is on the capture SSD                                                                    |
| `:443` frontend release                        | about 20.8 GiB (`prepare` with its ZIP)                                                                                      |
| LAN frontend release                           | about 23.7 GiB; not needed if the LAN build is retired (unified frontend)                                                    |
| Backend and Device Agent window (#1428 gate 0) | about 25 GiB: 20 GiB reserve + about 5 GiB for the bundle (images, layers); was about 33 GiB with the backup on the root SSD |

The two approved-clean manifests `642cb75f…` (image `wp2c-stage2-8a162f49`, 1.27 GB) and `6d782e2d…` (two `c296c58f` frontend copies, 0.39 GiB) bring the root SSD to about 23 GiB. That is enough for the `:443` release. The backend window still needs about 2 GiB more, from the retirement of duplicated frontend images and artifacts (unified frontend work package) or from the decision on the old UI images (#2004).
