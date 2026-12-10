# AWS Deployment (EC2, IAM, RDS, S3, CloudWatch)

> **Nothing in this repository creates AWS resources automatically.** Every step below is run by you, in your
> account, and may cost money. Prices depend on region and change over time — check the AWS Pricing Calculator
> and your Free Tier eligibility. Delete everything after the demo (section 9).

## 1. Target architecture (cost-conscious)

```
Internet ──► Security group sg-taskmgr-web (80 from your IP / 0.0.0.0/0 for the demo, 22 from your IP only)
               │
         EC2 t3.micro / t3.small (Amazon Linux 2023, Docker)
           proxy :80 ─► frontend, backend  (docker-compose.aws.yml, images from Docker Hub)
               │ 3306 (only from sg-taskmgr-web)
         RDS MySQL 8.4 db.t4g.micro, private, no public access  (optional; otherwise MySQL container + EBS volume)
               │
         S3 bucket taskmgr-backups-<unique> (private, encrypted)   CloudWatch: metrics, /taskmgr/app logs, alarms → SNS
```

Two variants:
* **A. Simplest:** one EC2 instance running `docker-compose.yml` (MySQL in a container, data on the instance's EBS volume).
* **B. Managed DB:** EC2 runs `docker-compose.aws.yml`; data in RDS. Recommended to demonstrate RDS.

## 2. IAM (least privilege, no long-lived keys on servers)

1. **Your own user:** don't use the root account. Use an IAM Identity Center user or an IAM user with MFA. Never paste access keys into the repo, Jenkins logs or chat.
2. **EC2 instance role** `taskmgr-ec2-role`:
   * IAM → Roles → Create role → *AWS service: EC2*.
   * Attach the AWS managed policy **CloudWatchAgentServerPolicy** (agent metrics/logs) — or, tighter, the inline policy in `scripts/aws/iam-policy-ec2-app.json` (replace `REGION`, `ACCOUNT_ID`, `BUCKET_NAME`). It allows only: writing logs under `/taskmgr/*`, publishing metrics in namespace `TaskMgr/EC2`, and putting/reading objects under `s3://BUCKET_NAME/backups/`.
   * Optional **AmazonSSMManagedInstanceCore** to administer the instance with Session Manager instead of SSH.
3. Applications on the instance (AWS CLI, Docker awslogs driver, CloudWatch agent) get temporary credentials automatically from the instance metadata service.

## 3. EC2

1. EC2 → Launch instance:
   * AMI **Amazon Linux 2023** (x86_64), type **t3.micro** (Free Tier eligible in many accounts) or t3.small.
   * Key pair: create one (download the `.pem`, keep it private) — or skip and use Session Manager.
   * Network: default VPC, **auto-assign public IP**; security group `sg-taskmgr-web`:
     | Type | Port | Source |
     |------|------|--------|
     | SSH | 22 | **My IP** only |
     | HTTP | 80 | My IP (or 0.0.0.0/0 for a short public demo) |
   * Storage 20 GiB gp3. Advanced → IAM instance profile `taskmgr-ec2-role`; **User data**: paste `scripts/aws/ec2-user-data.sh` (installs Docker, Compose, git, CloudWatch agent). Metadata: IMDSv2 required (default).
2. Connect: `ssh -i taskmgr.pem ec2-user@<public-ip>` (or EC2 → Connect → Session Manager). Check `docker version && docker compose version`.
3. Get the code: `git clone https://github.com/surajydev/Project361.git taskmgr && cd taskmgr`.

### Variant A (MySQL container on EC2)
```bash
cp .env.example .env && nano .env          # strong passwords; APP_PORT=80; BACKEND_IMAGE=yourname/taskmgr-backend ... IMAGE_TAG=<tag>
docker compose pull mysql
docker compose up -d --wait                # builds locally if images are not on Docker Hub (slow on t3.micro), or:
docker compose up -d --no-build --wait     # when IMAGE_TAG images were pushed by Jenkins
```

### Variant B (RDS) — see section 4 first
```bash
cp .env.aws.example .env && nano .env      # RDS endpoint, DB password, image names, IMAGE_TAG, AWS_REGION
mkdir -p certs && curl -fsSL -o certs/rds-global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
docker compose -f docker-compose.aws.yml pull
docker compose -f docker-compose.aws.yml up -d --wait
```

Verify from the instance and from your PC:
```bash
curl -fsS http://localhost/api/ready          # on EC2: {"ready":true,...}
curl -fsS http://<public-ip>/api/health       # from your PC
```
Open `http://<public-ip>/` → the DevOps page shows platform `aws-ec2-rds`, the image tag and CloudWatch *configured*.

**HTTPS:** not configured (no fabricated certificates). For a real deployment put an Application Load Balancer with an ACM certificate in front (TLS terminates at the ALB, ALB → EC2 on 80), or use a domain with Let's Encrypt (certbot) and add a `listen 443 ssl` server block to `nginx/nginx.conf`.

## 4. RDS MySQL (private)

1. Security group `sg-taskmgr-db`: inbound **MySQL/Aurora 3306 from source `sg-taskmgr-web`** (the EC2 group) — not from an IP, never 0.0.0.0/0.
2. RDS → Create database → Standard create → **MySQL 8.4** → template **Free tier** (if offered) or Dev/Test →
   `db.t4g.micro`, 20 GiB gp3, **Single-AZ**, master user `admin` with your own password (or "Manage in Secrets Manager"),
   VPC = same as EC2, **Public access: No**, security group `sg-taskmgr-db`, initial database name `task_db`,
   automated backups 1 day, deletion protection off (demo).
3. When *Available*, copy the **endpoint**. From the EC2 instance create the application user with least privilege:
   ```bash
   docker run --rm -it mysql:8.4 mysql -h <endpoint> -u admin -p --ssl-mode=REQUIRED
   ```
   ```sql
   CREATE USER 'taskuser'@'%' IDENTIFIED BY '<strong-password>' REQUIRE SSL;
   GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX ON task_db.* TO 'taskuser'@'%';
   ```
   (Schema: the backend creates the `tasks` table automatically; `database/init.sql` is the same schema for manual use.)
4. Configuration differences:

| Setting | Local (Compose) | AWS RDS |
|---------|----------------|---------|
| File | `docker-compose.yml` + `.env` | `docker-compose.aws.yml` + `.env` from `.env.aws.example` |
| `DB_HOST` | `mysql` (service name) | `<name>.<id>.<region>.rds.amazonaws.com` |
| TLS | off (private Docker network) | `DB_SSL=true`, CA `certs/rds-global-bundle.pem` |
| Backups | `scripts/backup-db.sh` | RDS automated backups/snapshots (+ optional script with `BACKUP_SOURCE=rds`) |
| Exposure | not published | private subnet, SG-to-SG rule only |

## 5. S3 backups / artifacts

```bash
BUCKET=taskmgr-backups-<random-suffix>
aws s3api create-bucket --bucket $BUCKET --region <region> --create-bucket-configuration LocationConstraint=<region>   # omit the config for us-east-1
aws s3api put-public-access-block --bucket $BUCKET --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --bucket $BUCKET --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-lifecycle-configuration --bucket $BUCKET --lifecycle-configuration '{"Rules":[{"ID":"expire-backups","Status":"Enabled","Filter":{"Prefix":"backups/"},"Expiration":{"Days":30}}]}'
```

Run a verified backup (on EC2, uses the instance role):
```bash
S3_BACKUP_BUCKET=$BUCKET ./scripts/backup-db.sh                    # Variant A (MySQL container)
S3_BACKUP_BUCKET=$BUCKET BACKUP_SOURCE=rds ./scripts/backup-db.sh  # Variant B (needs mysqldump: sudo dnf install -y mariadb105)
aws s3 ls s3://$BUCKET/backups/task_db/
```
The script fails (non-zero) if the dump is incomplete, lacks the `tasks` table, fails `gzip -t`, or the uploaded size differs.
Schedule it: `crontab -e` → `0 2 * * * cd /home/ec2-user/taskmgr && S3_BACKUP_BUCKET=... ./scripts/backup-db.sh >> /var/log/taskmgr-backup.log 2>&1` (log shipped to CloudWatch by the agent config).

Restore test: `gzip -dc backups/task_db_<stamp>.sql.gz | docker compose exec -T -e MYSQL_PWD=$DB_PASSWORD mysql mysql -u $DB_USER task_db`.

Jenkins artifacts can go to the same bucket under `artifacts/` (e.g. `aws s3 cp deploy-metadata.json s3://$BUCKET/artifacts/$IMAGE_TAG/`), if Jenkins runs with a role allowing that prefix.

## 6. Jenkins for AWS

Simplest: keep Jenkins local, push images to Docker Hub (`PUSH_IMAGES=true`), then deploy on EC2 manually or via the SSH stage in `docs/JENKINS_CICD.md` §9.
Jenkins on its own EC2 instance (t3.small+, 2 GB RAM minimum) works with `jenkins/docker-compose.yml`; open 8080 only to your IP (or use an SSH tunnel: `ssh -L 8081:localhost:8081 ec2-user@<jenkins-ip>`).

## 7. CloudWatch

See [`MONITORING.md` §6](MONITORING.md#6-amazon-cloudwatch-aws-deployment): default vs agent metrics, log group retention, alarms with SNS, missing-data behaviour, troubleshooting.

## 8. Secure administration checklist

- [ ] SSH only from your IP, or no SSH at all (Session Manager).
- [ ] MySQL/RDS port 3306 never open to the internet; RDS *Public access = No*.
- [ ] Prometheus/Grafana/Jenkins not exposed publicly (bound to 127.0.0.1 or SG-restricted; use SSH tunnels).
- [ ] No access keys on the instance; instance role only.
- [ ] `.env` on the server: `chmod 600 .env`.
- [ ] `sudo dnf update -y` regularly; IMDSv2 required.
- [ ] The app has **no authentication** — restrict port 80 to known IPs except during a short demo.

### 8.1 Security group of the live deployment

| Port | Source | Purpose |
|------|--------|---------|
| 22 | admin IP; AWS-managed prefix list `com.amazonaws.ap-south-1.ec2-instance-connect` | SSH from the laptop; **EC2 Instance Connect** (console "Connect" button) |
| 80 | admin IP | Application (Compose) |
| 8080 | admin IP | Application on the Docker Swarm cluster (stack `taskswarm`) |
| 8081 | admin IP; GitHub hook IPv4 ranges | Jenkins UI and GitHub webhook |
| 2377/tcp, 7946/tcp+udp, 4789/udp | the security group itself | Swarm management, gossip and overlay traffic between cluster nodes only |

The admin IP changes with the network; update the four admin rules when it does. The Swarm cluster (manager + two
t3.micro workers) is described in [SWARM_ORCHESTRATION.md](SWARM_ORCHESTRATION.md#3-multi-node-cluster-on-aws-ec2-live).

## 9. Cleanup (stop all charges)

```bash
# on the instance
docker compose -f docker-compose.aws.yml down      # or: docker compose down -v (deletes local DB volume)
```
In the console / CLI, delete in this order:
1. CloudWatch alarms: `aws cloudwatch delete-alarms --alarm-names taskmgr-ec2-cpu-high taskmgr-ec2-status-check taskmgr-ec2-memory-high`
2. Log groups: `aws logs delete-log-group --log-group-name /taskmgr/app` (and `/taskmgr/ec2/*`)
3. SNS topic: `aws sns delete-topic --topic-arn arn:aws:sns:REGION:ACCOUNT_ID:taskmgr-alarms`
4. RDS: `aws rds delete-db-instance --db-instance-identifier <id> --skip-final-snapshot` (or keep a final snapshot — snapshots also cost)
5. EC2: terminate the instance(s), including the two Swarm workers (`Role=swarm-worker`); release any **Elastic IP**; delete unattached **EBS volumes** and snapshots
6. S3: `aws s3 rm s3://$BUCKET --recursive && aws s3api delete-bucket --bucket $BUCKET`
7. Security groups `sg-taskmgr-db`, `sg-taskmgr-web`; IAM role `taskmgr-ec2-role` and its inline policy; key pair
8. Billing → Bills / Cost Explorer next day: confirm nothing is still running. Consider an AWS Budget alert (e.g. $5).
