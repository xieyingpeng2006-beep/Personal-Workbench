use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN},
    rand::{SecureRandom, SystemRandom},
};
use security_framework::os::macos::keychain::SecKeychain;
use zeroize::Zeroizing;

const SERVICE: &str = "com.personal.workbench";
const ACCOUNT: &str = "credential-wrapping-key-v1";
const HEADER: &[u8] = b"Hourchord-Keychain-v1\0";
const ITEM_NOT_FOUND: i32 = -25300;
const DUPLICATE_ITEM: i32 = -25299;

fn wrapping_key(create: bool) -> Result<LessSafeKey, String> {
    let keychain = SecKeychain::default().map_err(|_| "无法打开 macOS 钥匙串")?;
    let read_key = || keychain.find_generic_password(SERVICE, ACCOUNT);
    let password = match read_key() {
        Ok((password, _)) => password,
        Err(error) if create && error.code() == ITEM_NOT_FOUND => {
            let mut generated = Zeroizing::new([0_u8; 32]);
            SystemRandom::new()
                .fill(&mut *generated)
                .map_err(|_| "无法生成凭据加密密钥")?;
            match keychain.add_generic_password(SERVICE, ACCOUNT, generated.as_ref()) {
                Ok(()) => {}
                Err(error) if error.code() == DUPLICATE_ITEM => {}
                Err(_) => return Err("无法保存 macOS 钥匙串加密密钥".into()),
            }
            read_key().map_err(|_| "无法读取 macOS 钥匙串加密密钥")?.0
        }
        Err(_) => return Err("无法读取 macOS 钥匙串加密密钥".into()),
    };
    UnboundKey::new(&AES_256_GCM, password.as_ref())
        .map(LessSafeKey::new)
        .map_err(|_| "macOS 钥匙串加密密钥格式无效".into())
}

pub(crate) fn protect(input: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    if encrypt {
        let key = wrapping_key(true)?;
        let mut nonce = [0; NONCE_LEN];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(|_| "无法生成凭据加密参数")?;
        let mut data = input.to_vec();
        key.seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(HEADER),
            &mut data,
        )
        .map_err(|_| "凭据加密失败")?;
        return Ok([HEADER, &nonce, data.as_slice()].concat());
    }

    let (nonce, ciphertext) = input
        .strip_prefix(HEADER)
        .and_then(|data| data.split_first_chunk::<NONCE_LEN>())
        .ok_or("凭据格式无效。若数据来自 Windows，请在这台 Mac 重新输入凭据。")?;
    let mut data = Zeroizing::new(ciphertext.to_vec());
    let plain = wrapping_key(false)?
        .open_in_place(
            Nonce::assume_unique_for_key(*nonce),
            Aad::from(HEADER),
            &mut data,
        )
        .map_err(|_| "凭据解密失败")?;
    Ok(plain.to_vec())
}
