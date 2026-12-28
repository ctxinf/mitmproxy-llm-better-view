fn main() {
    println!("cargo:rerun-if-changed=web/dist");
    if !std::path::Path::new("web/dist/index.html").is_file() {
        panic!("Build the React app first: cd web && npm ci && npm run build");
    }
}
