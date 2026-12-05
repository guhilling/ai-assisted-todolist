# Cost

**Since #557 nothing in an environment bills by the hour.** The Go backend bills by the request,
and what is left besides is a few fixed items a month. What the container architecture cost
while it was up, measured from the bill, is [below](#until-557-the-containers), as history.

## Now

A month, before VAT. The fixed items at list price, and for both environments also with the ten
alarms and ten custom metrics CloudWatch includes
([pricing](https://aws.amazon.com/cloudwatch/pricing/)). Those cover everything on the same bill
together, so how much of them is left for TaskFest only the bill says:

| | One environment | Both | Both, with CloudWatch's free ten |
| --- | --- | --- | --- |
| Eleven alarms each, the orphan alarm (#208) and push's (#277) among them, $0.10 an alarm | $1.10 | $2.20 | $1.20 |
| The custom metric the orphan alarm's log filter publishes | $0.30 | $0.60 | nothing |
| The Google client secret in Secrets Manager | $0.40 | $0.80 | $0.80 |
| **Fixed** | **$1.80** | **$3.60** | **$2.00** |
| Apple's signing key in Secrets Manager, prod only, since 2026-11-29 (#642) | $0.40 in prod | $0.40 | $0.40 |
| **Fixed, with Apple's key** | **$1.80 qa, $2.20 prod** | **$4.00** | **$2.40** |
| The APNs key's secret in Secrets Manager, from when its key id is in `terraform.tfvars` (#277) | $0.40 | $0.80 | $0.80 |
| **Fixed, with both keys** | **$2.20 qa, $2.60 prod** | **$4.80** | **$3.20** |

Besides:

| | Per environment |
| --- | --- |
| The Go backend's requests: Lambda, API Gateway, DynamoDB, CloudFront | cents at TaskFest's traffic ([serverless.md](serverless.md#why)) |
| The site and attachment buckets, the logs | cents; attachments are at most 50 MB a user |
| The dashboard, qa's Cognito test accounts, the alerts topic and its mail | nothing |
| Push notifications (#277): the `push` function, one run per change to a task | cents; APNs, FCM and Workload Identity Federation charge nothing |

The prices of the fixed items, and those of the requests in
[serverless.md](serverless.md#why), were checked against AWS's price list for `eu-central-1` on
2026-11-23. The dashboards are free because CloudWatch includes three per account and the account
has no other since 2026-11-26; a fourth would cost $3 a month. The free ten alarms are alarm-hours
for the whole account, which has more than ten: they run out about halfway through a month, and
from then on every alarm is billed, so the alarms' cost comes in a month's second half (#558).
Cognito's Lite plan is free for the first 10,000 monthly active users. Route 53 bills the
account's two zones, $0.50 a month each, plus cents of queries; they exist for other reasons
anyway, and TaskFest's names are in one of them, `cloud.hilling.de`
([names-and-certificates.md](names-and-certificates.md)), which carries `project = taskfest` by
hand (#538).

Sending the Go backend's logs to the shared monitoring server, where an environment does (#508),
adds a fifth function within Lambda's free tier and cents of data out of AWS
([observability.md](observability.md#the-monitoring-server)); the server itself, a Hetzner VM
shared with other workloads, is about €6 a month and billed outside AWS.

**Attribution:** the `env` and `project` tags are **activated as cost allocation tags** in the
Billing console (free), so Cost Explorer splits the costs by them; for 14 November to 4 December
every untagged cent is accounted for ([below](#measured-14-november-to-4-december-2026)). The
alarms' charges carry no tag there, which is why the table above is per item.

**Budgets:** the account has three, made by hand in the Billing console for the whole account,
at **$8, $15 and $100** a month. The per-environment ones proposed for the containers (qa $25,
prod $40, $75 in all) were never created. **Tested in November** (#558): its $15.95 was above the
two lower ones, then at $1.50 and $15, and both mailed. With the containers gone, a month comes to
about $4.80 ([below](#measured-november-2026)), $5.70 with VAT, which a budget counts unless told
otherwise, so the one at $1.50 would have mailed every month. **It has been at $8 since 2026-12-05**
(Gunnar, #558), so that it mails only when something is wrong. It alerts at 100% of the actual
costs, which leaves about $2.30 for a few more secrets or alarms; an alert at a lower share, or on
the forecast, would need the amount raised by as much. It has not mailed yet: November's test of
the $1.50 and $15 budgets proved the way to the mailbox, and that $8 stays quiet in a normal month
is the arithmetic above.

### Measured: November 2026

From the invoice of 2026-12-01 (#558), the whole account, before VAT: **$15.95**. Most of it is
the containers, for the days an environment of them was up before they left the infrastructure
(#615, part of #557, merged 2026-11-15): without Inspector and ECR, which do not follow the
environments' up time, $11.42 at $1.86 a day is about six environment-days, not two environments
throughout. The Go backend served both environments from then on.

| | November |
| --- | --- |
| The containers, while up, before #615: ELB $3.59, ECS $2.93, RDS $4.26, public IPv4 $0.64, ECR $0.02, Inspector's image scans $1.52 | $12.96 |
| Secrets Manager: the two Google client secrets, and from late in the month Apple's and the APNs keys | $0.90 |
| Route 53: the account's two zones and their queries | $1.04 |
| CloudWatch: the alarms past the free ten, from 2026-11-22 | $0.67 |
| S3 | $0.32 |
| Cost Explorer's API, $0.01 a query | $0.05 |
| API Gateway | $0.01 |
| Lambda, DynamoDB, CloudFront, Cognito | $0.00 |
| **What goes on, without the containers** | **$2.99** |

The Go backend's requests came to a cent, as [serverless.md](serverless.md#why) expected; what
TaskFest costs is the fixed items above, and in a split by the `project` tag also
`cloud.hilling.de`'s $0.50 and its queries, since the zone carries the tag. Inspector is switched
off for every resource type now (checked 2026-12-02).

**Expected for December**, a whole month of the fixed items: about **$4.80**. Five secrets $2.00,
the account's 24 alarms about $1.40, for the 14 past the free ten (TaskFest's 22 and two of
another project's), the zones and their queries $1.05, S3 about $0.30, Cost Explorer's API a few
cents.

### Measured: 14 November to 4 December 2026

From Cost Explorer's daily figures (#558), the whole account: **$2.70** in 21 days before VAT, of
which $1.00 is the two zones' fees of 1 December, and $2.94 with the $0.24 VAT booked that day.

- **Nothing bills by the hour any more.** The containers' last items are an RDS backup's storage
  on 14 November ($0.02) and ECR's storage until 15 November (under a cent). No ECS, load
  balancer, public IPv4 address, RDS instance or Inspector scan after 14 November.
- **The Go backend's requests: about a cent and a half in three weeks.** API Gateway $0.009,
  DynamoDB $0.004, Lambda and CloudFront nothing, within their free tiers.
- **What a month costs** is the fixed items, as the table above says: Secrets Manager $0.69 in the
  21 days, the alarms $0.67 from 22 to 30 November, the zones, and S3's requests, $0.25, the
  largest variable item, which the other project's site shares. From 2 to 4 December the account
  ran at $0.073 a day, $2.27 a month, before the zones and the alarms of the month's second half:
  about $4.70 with them, a little under the $4.80 expected.
- **By the `project` tag:** TaskFest $1.26: prod $0.40, qa $0.34, and `cloud.hilling.de` $0.52,
  whose fee of 1 December carries `project = taskfest` (#538). The account's other project $0.76,
  its own zone's fee included. **Untagged: $0.92**: the alarms' $0.67, since Cost Explorer puts
  CloudWatch's alarm charges on no tag, the VAT and the one Cost Explorer query of the 21 days. So
  only the table above gives TaskFest's share of the alarms: 22 of the account's 24.
- **Not TaskFest's:** an Elastic File System from 2019, "EFS Demo", 6 KB, which costs nothing
  measurable.

The list prices in the table above hold.

## Until #557: the containers

**Measured, not estimated**, from qa's bill in Cost Explorer for 1–4 October 2026 (#117). qa ran
for only a few hours in that window, so the figures below are the **hourly rates actually billed
in eu-central-1**, multiplied out; they hold however long an environment runs. Prices are net —
the invoice adds VAT (19 % in Germany), which Cost Explorer shows as a separate *Tax* line.

One environment, **while up**:

| | Billed rate | Per day | Per month, if never shut down |
| --- | --- | --- | --- |
| ALB | $0.027/h | $0.65 | $19.70, plus load-balancer capacity units, ~$0 at demo traffic |
| Fargate, 0.5 vCPU / 1 GB, x86 | $0.0284/h | $0.68 | $20.70 |
| *or* Fargate, same size, Graviton (ARM64) | $0.0227/h | $0.55 | $16.58 |
| RDS `db.t4g.micro`, single-AZ | $0.0191/h | $0.46 | $13.90 |
| RDS storage, 20 GB gp3 | $0.135/GB-month | $0.09 | $2.70 |
| **Public IPv4 address** of the task | $0.005/h | $0.12 | $3.65 |
| CloudFront, S3, CloudWatch, DNS queries | | | cents at demo traffic |
| **Total**, with x86 | **~$0.083/h** | **~$2.00** | **~$61** |
| **Total**, with Graviton, as both environments run | **~$0.077/h** | **~$1.86** | **~$56** |

**Graviton (#250)** is $0.03725 per vCPU-hour and $0.00409 per GB-hour in Frankfurt against x86's
$0.04656 and $0.00511 (AWS's price list for `eu-central-1`, 2026-10-09): 20% less for the backend
task, $0.0057 an hour, about $4 a month at 24/7. The short migrate and db-bootstrap tasks save the
same share of almost nothing. Both environments ran on Graviton.

Two things the earlier estimate (~$50) missed: **public IPv4 addresses are billed**, since 2024,
at $0.005 an hour each — the price of running the task in a public subnet instead of paying for
a NAT gateway, and still the far cheaper side of that trade — and Frankfurt's prices are a little
above the US East rates the estimate used. Seven days of backups and Performance Insights stayed
within their free allowances, as expected.

**While down** — what `env.sh down` left: about **$1 a month**. The Route 53 zone ($0.50, which
exists for other reasons anyway), the Google client secret ($0.40), and cents for the final
snapshots, the site, flow-log and attachment buckets and the logs. Attachments are at most
50 MB a user, so their storage is fractions of a cent. The orphan alarm (#208) adds about **$0.40 a
month** per environment, up or down: $0.10 for the alarm and $0.30 for the custom metric its log
filter publishes. The alerts topic, its email delivery and the SSM parameter holding the address
are free at this volume. qa's Cognito test accounts (#190) add
nothing: Cognito's Lite plan is free for the first 10,000 monthly active users, and the app
client's secret is an SSM standard parameter, which is free too — chosen over a Secrets Manager
secret, which would have been another $0.40.

That was the container architecture's cost model: **qa cost about $1.86 for each day it was up, on
Graviton, and close to nothing otherwise.** Forgetting it for a month was about $56; prod cost the
same. It is why the backend moved to Lambda ([serverless.md](serverless.md#why)).

**Image scanning**, whether the environment was up or not: Amazon Inspector at $0.09 per image's
first scan and $0.01 per rescan, plus ECR storage for at most fifteen cached images, about 3 GB
at $0.10 per GB-month — **under $1 a month** ([image scanning](image-scanning.md)).

**Avoided: a NAT gateway**, at about $33 a month per environment — the largest line item the
container architecture did not have.

