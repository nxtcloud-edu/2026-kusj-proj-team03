# 최소 권한 IAM. 같은 정책을 JSON으로 풀어 쓴 예시는 infrastructure/iam/*.json 에 있다.
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

# ---------- Gemini Lambda ----------
resource "aws_iam_role" "gemini_lambda" {
  name               = "${local.name}-gemini-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

# VPC ENI 생성 + CloudWatch Logs 쓰기 (AWS 관리형 정책)
resource "aws_iam_role_policy_attachment" "gemini_vpc" {
  role       = aws_iam_role.gemini_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

data "aws_iam_policy_document" "gemini_lambda" {
  statement {
    sid       = "ReadOwnSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.worker.arn, aws_secretsmanager_secret.gemini.arn]
  }
}

resource "aws_iam_role_policy" "gemini_lambda" {
  name   = "secrets"
  role   = aws_iam_role.gemini_lambda.id
  policy = data.aws_iam_policy_document.gemini_lambda.json
}

# ---------- Bedrock(Nova) Lambda ----------
resource "aws_iam_role" "nova_lambda" {
  name               = "${local.name}-nova-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "nova_vpc" {
  role       = aws_iam_role.nova_lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

data "aws_iam_policy_document" "nova_lambda" {
  statement {
    sid       = "ReadDbSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.worker.arn]
  }
  statement {
    sid     = "InvokeNovaOnly"
    actions = ["bedrock:InvokeModel"] # Converse API도 이 권한을 쓴다
    resources = startswith(var.bedrock_model_id, "amazon.") ? [
      "arn:aws:bedrock:${var.region}::foundation-model/${var.bedrock_model_id}"
      ] : [
      "arn:aws:bedrock:${var.region}:${local.account_id}:inference-profile/${var.bedrock_model_id}",
      "arn:aws:bedrock:*::foundation-model/${join(".", slice(split(".", var.bedrock_model_id), 1, length(split(".", var.bedrock_model_id))))}",
    ]
  }
}

resource "aws_iam_role_policy" "nova_lambda" {
  name   = "secrets-and-bedrock"
  role   = aws_iam_role.nova_lambda.id
  policy = data.aws_iam_policy_document.nova_lambda.json
}

# ---------- EC2 (Express) ----------
data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "ec2" {
  name               = "${local.name}-ec2"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

# SSH 대신 Session Manager / Run Command로 접속·배포
resource "aws_iam_role_policy_attachment" "ec2_ssm" {
  role       = aws_iam_role.ec2.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy_attachment" "ec2_cwagent" {
  role       = aws_iam_role.ec2.name
  policy_arn = "arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy"
}

data "aws_iam_policy_document" "ec2_app" {
  statement {
    sid       = "InvokeAiLambdas"
    actions   = var.lambda_invoke_mode == "url" ? ["lambda:InvokeFunction", "lambda:InvokeFunctionUrl"] : ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.gemini.arn, aws_lambda_function.nova.arn]
  }
  statement {
    sid       = "ReadDbSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = compact([aws_secretsmanager_secret.app.arn, try(var.origin_tls.secret_arn, "")])
  }
  statement {
    sid       = "BootstrapRead"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [local.db_secret_arn, aws_secretsmanager_secret.worker.arn]
    condition {
      test     = "DateLessThan"
      variable = "aws:CurrentTime"
      values   = [local.bootstrap_until]
    }
  }
  statement {
    sid     = "InitializeDbUsers"
    actions = ["secretsmanager:PutSecretValue"]
    condition {
      test     = "DateLessThan"
      variable = "aws:CurrentTime"
      values   = [local.bootstrap_until]
    }
    resources = [aws_secretsmanager_secret.worker.arn, aws_secretsmanager_secret.app.arn]
  }
  statement {
    sid       = "ReadReleaseArtifacts"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.artifacts.arn}/backend/*"]
  }
}

resource "aws_iam_role_policy" "ec2_app" {
  name   = "app"
  role   = aws_iam_role.ec2.id
  policy = data.aws_iam_policy_document.ec2_app.json
}

resource "aws_iam_instance_profile" "ec2" {
  name = "${local.name}-ec2"
  role = aws_iam_role.ec2.name
}
