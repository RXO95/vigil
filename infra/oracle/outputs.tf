output "ssh" {
  value = "ssh -i ~/.ssh/vigil ubuntu@${oci_core_instance.vigil.public_ip}"
}
