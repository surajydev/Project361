#!/usr/bin/env bash
# =============================================================================
# Amazon CloudWatch setup for the EC2 deployment (run from an admin machine
# with the AWS CLI profile of the deployer user, e.g. AWS_PROFILE=taskmgr).
#
#   INSTANCE_ID=i-... ALERT_EMAIL=you@example.com bash monitoring/cloudwatch/setup-cloudwatch.sh
#
# Creates (idempotent – re-running updates in place):
#   * log group /taskmgr/app (14-day retention) – container logs via awslogs
#   * metric filters on the backend's JSON request logs -> namespace TaskMgr/App:
#       HttpRequests, Http4xxErrors, Http5xxErrors, HttpLatencyMs
#   * SNS topic taskmgr-alerts with an e-mail subscription (confirm the e-mail)
#   * 6 alarms (EC2 CPU, status check; agent memory, disk; app 5xx, latency)
#   * dashboard "TaskMgr" from monitoring/cloudwatch/dashboard.json
# The CloudWatch agent itself is configured on the instance with
# scripts/cloudwatch-agent-config.json (see docs/MONITORING.md).
# =============================================================================
set -euo pipefail
export MSYS_NO_PATHCONV=1
: "${INSTANCE_ID:?set INSTANCE_ID}"
REGION="${AWS_REGION:-ap-south-1}"
LOG_GROUP="${CLOUDWATCH_LOG_GROUP:-/taskmgr/app}"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
DIR="$(cd "$(dirname "$0")" && pwd)"
cw() { aws --region "$REGION" "$@"; }

echo "[cw] log group $LOG_GROUP"
cw logs create-log-group --log-group-name "$LOG_GROUP" 2>/dev/null || true
cw logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 14

echo "[cw] metric filters"
cw logs put-metric-filter --log-group-name "$LOG_GROUP" --filter-name taskmgr-http-requests \
  --filter-pattern '{ $.msg = "request" }' \
  --metric-transformations metricName=HttpRequests,metricNamespace=TaskMgr/App,metricValue=1,defaultValue=0,unit=Count
cw logs put-metric-filter --log-group-name "$LOG_GROUP" --filter-name taskmgr-http-4xx \
  --filter-pattern '{ $.msg = "request" && $.status >= 400 && $.status < 500 }' \
  --metric-transformations metricName=Http4xxErrors,metricNamespace=TaskMgr/App,metricValue=1,defaultValue=0,unit=Count
cw logs put-metric-filter --log-group-name "$LOG_GROUP" --filter-name taskmgr-http-5xx \
  --filter-pattern '{ $.msg = "request" && $.status >= 500 }' \
  --metric-transformations metricName=Http5xxErrors,metricNamespace=TaskMgr/App,metricValue=1,defaultValue=0,unit=Count
cw logs put-metric-filter --log-group-name "$LOG_GROUP" --filter-name taskmgr-http-latency \
  --filter-pattern '{ $.msg = "request" && $.durationMs = * }' \
  --metric-transformations 'metricName=HttpLatencyMs,metricNamespace=TaskMgr/App,metricValue=$.durationMs,unit=Milliseconds'

echo "[cw] SNS topic"
TOPIC="$(cw sns create-topic --name taskmgr-alerts --query TopicArn --output text)"
if [ -n "${ALERT_EMAIL:-}" ]; then
  cw sns subscribe --topic-arn "$TOPIC" --protocol email --notification-endpoint "$ALERT_EMAIL" >/dev/null
  echo "[cw] subscription e-mail sent to $ALERT_EMAIL (click the confirmation link)"
fi
ACT=(--alarm-actions "$TOPIC" --ok-actions "$TOPIC")

echo "[cw] alarms"
DISK_DIMS="$(cw cloudwatch list-metrics --namespace TaskMgr/EC2 --metric-name disk_used_percent \
  --dimensions Name=InstanceId,Value="$INSTANCE_ID" Name=path,Value=/ \
  --query 'Metrics[0].Dimensions[].[join(`=`,[`Name`,Name]),join(`=`,[`Value`,Value])]' --output text | awk '{printf "%s,%s ", $1, $2}')"
cw cloudwatch put-metric-alarm --alarm-name taskmgr-ec2-high-cpu --alarm-description "CPU above 80% for 10 minutes" \
  --namespace AWS/EC2 --metric-name CPUUtilization --dimensions Name=InstanceId,Value="$INSTANCE_ID" --statistic Average \
  --period 300 --evaluation-periods 2 --threshold 80 --comparison-operator GreaterThanThreshold --treat-missing-data missing "${ACT[@]}"
cw cloudwatch put-metric-alarm --alarm-name taskmgr-ec2-status-check-failed --alarm-description "Instance or system status check failed" \
  --namespace AWS/EC2 --metric-name StatusCheckFailed --dimensions Name=InstanceId,Value="$INSTANCE_ID" --statistic Maximum \
  --period 300 --evaluation-periods 1 --threshold 1 --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching "${ACT[@]}"
cw cloudwatch put-metric-alarm --alarm-name taskmgr-ec2-high-memory --alarm-description "Memory above 85% for 10 minutes (CloudWatch agent)" \
  --namespace TaskMgr/EC2 --metric-name mem_used_percent --dimensions Name=InstanceId,Value="$INSTANCE_ID" --statistic Average \
  --period 300 --evaluation-periods 2 --threshold 85 --comparison-operator GreaterThanThreshold --treat-missing-data missing "${ACT[@]}"
if [ -n "$DISK_DIMS" ]; then
  # shellcheck disable=SC2086
  cw cloudwatch put-metric-alarm --alarm-name taskmgr-ec2-low-disk --alarm-description "Root disk more than 85% used (CloudWatch agent)" \
    --namespace TaskMgr/EC2 --metric-name disk_used_percent --dimensions $DISK_DIMS --statistic Maximum \
    --period 300 --evaluation-periods 1 --threshold 85 --comparison-operator GreaterThanThreshold --treat-missing-data missing "${ACT[@]}"
else
  echo "[cw] disk metric not found yet (is the CloudWatch agent running?) - skipping the disk alarm"
fi
cw cloudwatch put-metric-alarm --alarm-name taskmgr-app-5xx-errors --alarm-description "5 or more HTTP 5xx responses within 5 minutes" \
  --namespace TaskMgr/App --metric-name Http5xxErrors --statistic Sum --period 300 --evaluation-periods 1 \
  --threshold 5 --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching "${ACT[@]}"
cw cloudwatch put-metric-alarm --alarm-name taskmgr-app-slow-responses --alarm-description "Average API response time above 1000 ms for 5 minutes" \
  --namespace TaskMgr/App --metric-name HttpLatencyMs --statistic Average --period 300 --evaluation-periods 1 \
  --threshold 1000 --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching "${ACT[@]}"

echo "[cw] dashboard TaskMgr"
sed "s/ACCOUNT_ID/$ACCOUNT_ID/g; s/INSTANCE_ID/$INSTANCE_ID/g" "$DIR/dashboard.json" > "$DIR/.dashboard.rendered.json"
cw cloudwatch put-dashboard --dashboard-name TaskMgr --dashboard-body "file://$DIR/.dashboard.rendered.json" >/dev/null
rm -f "$DIR/.dashboard.rendered.json"
echo "[cw] done: https://$REGION.console.aws.amazon.com/cloudwatch/home?region=$REGION#dashboards/dashboard/TaskMgr"
