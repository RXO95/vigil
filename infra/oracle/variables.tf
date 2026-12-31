variable "tenancy_ocid" {
  description = "Your account's ID. Cloud Shell provides it as $OCI_TENANCY."
  type        = string
}

variable "region" {
  description = "Your home region. Always Free servers work only there."
  type        = string
}

variable "ssh_public_key" {
  description = "Contents of the .pub file, never the private key."
  type        = string
  validation {
    condition     = can(regex("^(ssh-|ecdsa-)", var.ssh_public_key))
    error_message = "This must be a public key, starting with ssh- or ecdsa-."
  }
}

variable "my_ip" {
  description = "The only IPv4 address allowed to use SSH, without a /32."
  type        = string
  validation {
    condition     = can(cidrhost("${var.my_ip}/32", 0)) && var.my_ip != "0.0.0.0"
    error_message = "This must be a single IPv4 address, such as 203.0.113.7."
  }
}

variable "availability_domain" {
  description = "1, 2 or 3. Try another if Oracle reports no capacity. Some regions have only 1."
  type        = number
  default     = 1
}
