fn main() {
    napi_build::setup();
    // Avoid embedding the absolute build directory in the Mach-O install name.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-cdylib-link-arg=-Wl,-install_name,@rpath/codeintus_core.node");
    }
}
