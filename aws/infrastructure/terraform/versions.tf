terraform {
  required_version = ">= 1.7"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.80, < 7.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
  # 팀으로 운영할 때는 S3 원격 상태를 쓰세요(docs/DEPLOYMENT.md 참고).
  # backend "s3" {
  #   bucket       = "my-tfstate-bucket"
  #   key          = "tarot-gg/terraform.tfstate"
  #   region       = "us-east-1"
  #   use_lockfile = true
  # }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.lab_account_id]
  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {
  lifecycle {
    postcondition {
      condition     = var.origin_tls == null ? true : startswith(var.origin_tls.secret_arn, "arn:aws:secretsmanager:us-east-1:${var.lab_account_id}:secret:")
      error_message = "The origin certificate must be in the expected lab account."
    }
    postcondition {
      condition     = self.arn == "arn:aws:iam::${var.lab_account_id}:user/${var.lab_iam_user}"
      error_message = "Unexpected AWS principal. Use the designated lab IAM identity."
    }
  }
}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name       = "${var.project}-${var.environment}"
  account_id = data.aws_caller_identity.current.account_id
  azs        = slice(data.aws_availability_zones.available.names, 0, 2)
}
