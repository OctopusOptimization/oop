use std::{fs::File, io::{self, Read, Write}, path::Path};

#[cfg(windows)]
pub const FILE_NAME: &str = "easyscholar.dpapi";
#[cfg(not(windows))]
pub const FILE_NAME: &str = "easyscholar.secret";

pub fn read(path: &Path) -> io::Result<Option<String>> {
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    #[cfg(target_os = "linux")]
    require_private(&file)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    let decrypted = crypt(bytes, false)?;
    String::from_utf8(decrypted)
        .map(Some)
        .map_err(io::Error::other)
}

pub fn write(path: &Path, value: &str) -> io::Result<()> {
    let encrypted = crypt(value.as_bytes().to_vec(), true)?;
    let directory = path.parent().expect("credential file has a parent");
    std::fs::create_dir_all(directory)?;
    let mut staged = tempfile::NamedTempFile::new_in(directory)?;
    #[cfg(target_os = "linux")]
    require_private(staged.as_file())?;
    staged.write_all(&encrypted)?;
    staged.as_file().sync_all()?;
    staged.persist(path)?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn require_private(file: &File) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.permissions().mode() & 0o077 != 0 {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "Credential file must be private"));
    }
    Ok(())
}

#[cfg(windows)]
fn crypt(mut bytes: Vec<u8>, encrypt: bool) -> io::Result<Vec<u8>> {
    use std::{
        ptr::{null, null_mut},
        slice,
    };
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };

    let source = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().map_err(io::Error::other)?,
        pbData: bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // DPAPI allocates the output with LocalAlloc. The input lives through the call.
    let success = unsafe {
        if encrypt {
            CryptProtectData(
                &source,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &source,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if success == 0 {
        return Err(io::Error::last_os_error());
    }
    if output.pbData.is_null() {
        return Ok(Vec::new());
    }
    // Copy the bytes before releasing the buffer owned by Windows.
    let result = unsafe { slice::from_raw_parts(output.pbData, output.cbData as usize) }.to_vec();
    unsafe {
        LocalFree(output.pbData.cast());
    }
    Ok(result)
}

#[cfg(target_os = "linux")]
fn crypt(bytes: Vec<u8>, _encrypt: bool) -> io::Result<Vec<u8>> {
    Ok(bytes)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn crypt(_bytes: Vec<u8>, _encrypt: bool) -> io::Result<Vec<u8>> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "DPAPI is available on Windows",
    ))
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn portable_credentials_require_private_permissions() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join(FILE_NAME);
        assert!(read(&path).unwrap().is_none());
        write(&path, "test-value").unwrap();
        assert_eq!(read(&path).unwrap().as_deref(), Some("test-value"));
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(read(&path).unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        write(&path, "").unwrap();
        assert_eq!(read(&path).unwrap().as_deref(), Some(""));
    }
}
