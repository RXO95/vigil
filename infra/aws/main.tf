terraform {
  required_version = ">= 1.10"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.75" }
    archive = { source = "hashicorp/archive", version = "~> 2.8" }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "vigil", managed-by = "terraform" }
  }
}

data "aws_caller_identity" "current" {}

# --- The check -------------------------------------------------------------

data "archive_file" "watchdog" {
  type        = "zip"
  source_file = "${path.module}/lambda/index.mjs"
  output_path = "${path.module}/watchdog.zip"
}

resource "aws_cloudwatch_log_group" "watchdog" {
  name              = "/aws/lambda/vigil-watchdog"
  retention_in_days = 14
}

resource "aws_iam_role" "watchdog" {
  name = "vigil-watchdog"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

# It may write to its own log and nothing else.
resource "aws_iam_role_policy" "watchdog" {
  name = "write-own-logs"
  role = aws_iam_role.watchdog.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.watchdog.arn}:*"
    }]
  })
}

resource "aws_lambda_function" "watchdog" {
  function_name    = "vigil-watchdog"
  role             = aws_iam_role.watchdog.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.watchdog.output_path
  source_code_hash = data.archive_file.watchdog.output_base64sha256
  timeout          = 15
  memory_size      = 128
  environment {
    variables = { URLS = jsonencode(var.urls) }
  }
  depends_on = [aws_cloudwatch_log_group.watchdog]
}

# A failed run is the signal, so do not hide it by retrying.
resource "aws_lambda_function_event_invoke_config" "watchdog" {
  function_name          = aws_lambda_function.watchdog.function_name
  maximum_retry_attempts = 0
}

# --- The schedule ----------------------------------------------------------

resource "aws_iam_role" "schedule" {
  name = "vigil-schedule"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
      Condition = { StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "schedule" {
  name = "run-watchdog"
  role = aws_iam_role.schedule.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = aws_lambda_function.watchdog.arn
    }]
  })
}

resource "aws_scheduler_schedule" "watchdog" {
  name                = "vigil-watchdog"
  schedule_expression = "rate(5 minutes)"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = aws_lambda_function.watchdog.arn
    role_arn = aws_iam_role.schedule.arn
  }
}

# --- The alert -------------------------------------------------------------

resource "aws_sns_topic" "alerts" {
  name = "vigil-alerts"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_metric_alarm" "watchdog" {
  alarm_name          = "vigil-site-unreachable"
  alarm_description   = "A site failed two checks in a row. The Lambda log says which one."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.watchdog.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  # No data means the watchdog itself has stopped, which is also a problem.
  treat_missing_data = "breaching"
  alarm_actions      = [aws_sns_topic.alerts.arn]
  ok_actions         = [aws_sns_topic.alerts.arn]
}

# --- The safety net --------------------------------------------------------

resource "aws_budgets_budget" "monthly" {
  name         = "vigil-monthly"
  budget_type  = "COST"
  limit_amount = "1"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 50
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
}
