# nat_mode = "instance": NAT Gateway 대신 작은 EC2를 NAT로 쓴다(월 약 $4 + 공인 IP, NAT Gateway는 약 $33).
# 대가: 단일 AZ·단일 인스턴스라 이 인스턴스가 멈추면 Lambda의 외부 호출(Gemini, Bedrock, Secrets Manager)이 실패한다.
#       하드웨어 장애는 아래 경보가 자동 복구한다. OS 패치는 dnf-automatic이 보안 업데이트만 자동 적용한다.
data "aws_ssm_parameter" "nat_ami" {
  count = var.nat_mode == "instance" ? 1 : 0
  name  = var.nat_instance_ami_ssm_parameter
}

resource "aws_security_group" "nat" {
  count       = var.nat_mode == "instance" ? 1 : 0
  name        = "${local.name}-nat"
  description = "NAT instance: traffic from private subnets only"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name}-nat" }
}

resource "aws_vpc_security_group_ingress_rule" "nat_from_private" {
  count             = var.nat_mode == "instance" ? 2 : 0
  security_group_id = aws_security_group.nat[0].id
  description       = "All traffic from private subnet ${count.index + 1}"
  ip_protocol       = "-1"
  cidr_ipv4         = aws_subnet.private[count.index].cidr_block
}

resource "aws_vpc_security_group_egress_rule" "nat_all" {
  count             = var.nat_mode == "instance" ? 1 : 0
  security_group_id = aws_security_group.nat[0].id
  description       = "Forward to the internet"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_instance" "nat" {
  count                  = var.nat_mode == "instance" ? 1 : 0
  ami                    = data.aws_ssm_parameter.nat_ami[0].value
  instance_type          = var.nat_instance_type
  subnet_id              = aws_subnet.public[0].id
  vpc_security_group_ids = [aws_security_group.nat[0].id]
  source_dest_check      = false # 다른 주소로 가는 패킷을 전달하려면 꺼야 한다

  metadata_options {
    http_tokens = "required"
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 8
    encrypted   = true
  }

  user_data = <<-EOF
    #!/bin/bash
    set -euxo pipefail
    dnf install -y iptables-services dnf-automatic
    echo 'net.ipv4.ip_forward = 1' > /etc/sysctl.d/90-nat.conf
    sysctl -p /etc/sysctl.d/90-nat.conf
    IFACE=$(ip route show default | awk '{print $5}' | head -n1)
    iptables -t nat -A POSTROUTING -o "$IFACE" -j MASQUERADE
    iptables -F FORWARD
    iptables -P FORWARD ACCEPT
    service iptables save
    systemctl enable --now iptables
    sed -i 's/^upgrade_type.*/upgrade_type = security/; s/^apply_updates.*/apply_updates = yes/' /etc/dnf/automatic.conf
    systemctl enable --now dnf-automatic.timer
  EOF

  tags = { Name = "${local.name}-nat" }

  lifecycle {
    ignore_changes = [ami]
  }
}

# 공인 IP를 고정해 두면 Gemini 쪽에서 IP 제한을 걸 때도 쓸 수 있다.
resource "aws_eip" "nat_instance" {
  count    = var.nat_mode == "instance" ? 1 : 0
  domain   = "vpc"
  instance = aws_instance.nat[0].id
  tags     = { Name = "${local.name}-nat-instance" }
}

resource "aws_cloudwatch_metric_alarm" "nat_recover" {
  count               = var.nat_mode == "instance" ? 1 : 0
  alarm_name          = "${local.name}-nat-system-check"
  namespace           = "AWS/EC2"
  metric_name         = "StatusCheckFailed_System"
  dimensions          = { InstanceId = aws_instance.nat[0].id }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 2
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  alarm_actions       = ["arn:aws:automate:${var.region}:ec2:recover", aws_sns_topic.alerts.arn]
}
