package tz.co.sifex.api.auth;

public record LoginRequest(String email, String password, String code, String device) {}
