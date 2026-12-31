# One Always Free Arm server and the network around it.
terraform {
  required_version = ">= 1.3"
  required_providers {
    oci = { source = "oracle/oci", version = "~> 10.1" }
  }
}

# Run from Oracle Cloud Shell, this is already signed in, so no key is stored.
provider "oci" {
  region = var.region
}

data "oci_identity_availability_domains" "all" {
  compartment_id = var.tenancy_ocid
}

data "oci_core_images" "ubuntu" {
  compartment_id           = var.tenancy_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = "VM.Standard.A1.Flex"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

# --- Network ---------------------------------------------------------------

resource "oci_core_vcn" "vigil" {
  compartment_id = var.tenancy_ocid
  display_name   = "vigil"
  cidr_blocks    = ["10.0.0.0/16"]
  dns_label      = "vigil"
}

resource "oci_core_internet_gateway" "vigil" {
  compartment_id = var.tenancy_ocid
  vcn_id         = oci_core_vcn.vigil.id
  display_name   = "vigil"
}

resource "oci_core_route_table" "vigil" {
  compartment_id = var.tenancy_ocid
  vcn_id         = oci_core_vcn.vigil.id
  display_name   = "vigil"
  route_rules {
    destination       = "0.0.0.0/0"
    network_entity_id = oci_core_internet_gateway.vigil.id
  }
}

# No web ports are open. Visitors arrive through the Cloudflare Tunnel, which
# the server dials out to. SSH is the only way in, and from one address only.
resource "oci_core_security_list" "vigil" {
  compartment_id = var.tenancy_ocid
  vcn_id         = oci_core_vcn.vigil.id
  display_name   = "vigil"

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }

  ingress_security_rules {
    description = "SSH from my address"
    source      = "${var.my_ip}/32"
    protocol    = "6" # TCP
    tcp_options {
      min = 22
      max = 22
    }
  }

  # Lets routers report that a packet is too big. Without it some
  # connections hang for no visible reason.
  ingress_security_rules {
    description = "Path MTU discovery"
    source      = "0.0.0.0/0"
    protocol    = "1" # ICMP
    icmp_options {
      type = 3
      code = 4
    }
  }
}

resource "oci_core_subnet" "vigil" {
  compartment_id    = var.tenancy_ocid
  vcn_id            = oci_core_vcn.vigil.id
  display_name      = "vigil"
  cidr_block        = "10.0.0.0/24"
  dns_label         = "main"
  route_table_id    = oci_core_route_table.vigil.id
  security_list_ids = [oci_core_security_list.vigil.id]
}

# --- Server ----------------------------------------------------------------

resource "oci_core_instance" "vigil" {
  compartment_id      = var.tenancy_ocid
  availability_domain = data.oci_identity_availability_domains.all.availability_domains[var.availability_domain - 1].name
  display_name        = "vigil"
  shape               = "VM.Standard.A1.Flex"

  # The whole Always Free allowance. Anything larger is not free.
  shape_config {
    ocpus         = 2
    memory_in_gbs = 12
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu.images[0].id
    boot_volume_size_in_gbs = 100 # of 200 free
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.vigil.id
    assign_public_ip = true
  }

  # Only the newer metadata service, which is harder to trick a program into calling.
  instance_options {
    are_legacy_imds_endpoints_disabled = true
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data           = filebase64("${path.module}/../../scripts/server-setup.sh")
  }

  lifecycle {
    # A newer Ubuntu image or an edited setup script must not replace a
    # running server and its data.
    ignore_changes = [source_details[0].source_id, metadata["user_data"]]
  }
}
