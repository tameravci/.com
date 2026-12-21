---
title: "Using Pi Hole as DNS through OpenVPN on TPLink router"
slug: "using-pi-hole-as-dns-through-openvpn-on-tplink-router"
date: 2021-08-20
description: "Frustrated because the TPLink router I have is very limited when it comes to OpenVPN server configuration. And the authentication scheme is a joke (just a opvn..."
tags: ["engineering"]
---

Frustrated because the TPLink router I have is very limited when it comes to OpenVPN server configuration. And the authentication scheme is a joke (just a opvn client config with the private key in it, no client whitelisting nothing). I think the server end of this service is run remotely on TPLink servers.

I can't configure server.conf such that I can follow this [https://docs.pi-hole.net/guides/vpn/openvpn/dual-operation/](https://docs.pi-hole.net/guides/vpn/openvpn/dual-operation/) 

The reason I'm doing all this is because I want my phone to stay connected to the home network at all times through the VPN and still use Pi Hole as DNS so all the ads are blocked on the go :-) 

Is it time to move to [https://pivpn.io/](https://pivpn.io/) ?
