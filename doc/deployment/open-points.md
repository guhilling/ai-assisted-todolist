# Open points

The container architecture's open points, on ECS blue/green and CloudFront's VPC origins, went
with it (#557). Two on costs are settled by #558: the prices are `eu-central-1`'s, and the split
by tag is checked against the bill
([cost.md](cost.md#measured-14-november-to-4-december-2026)), except for the alarms, whose
charges carry no tag: only the list prices split them by environment.

## Deliberately not in this plan

- **High availability.** Explicitly not a requirement. The Go backend is regional, as Lambda and
  DynamoDB are, without anything being built for it.
- **Multi-region, WAF, private subnets.** Each is a real commercial requirement and none is
  demonstrated by having it here.


## To verify before building

Honest gaps, because a plan that hides them is worse than one that names them:

- **Whether a GitHub environment secret is genuinely unreadable** from a workflow run that has
  not passed the approval gate — the prod key's protection rests on it.
