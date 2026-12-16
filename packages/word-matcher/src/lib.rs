// One isolated, single-threaded WASM instance per compiled dictionary.
// Only pattern numbers cross back to JS. No foreign pointer is dereferenced.
use aho_corasick::{AhoCorasick, AhoCorasickKind};
use std::cell::RefCell;

#[derive(Default)]
struct State {
    matcher: Option<AhoCorasick>,
    input: Vec<u8>,
    counts: Vec<u32>,
    matches: Vec<u32>,
}

thread_local! { static STATE: RefCell<State> = RefCell::default(); }

#[no_mangle]
pub extern "C" fn input(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|s| {
        s.input.resize(len, 0);
        s.input.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn compile() -> usize {
    STATE.with_borrow_mut(|s| {
        let patterns = s.input.split(|c| *c == b'\n');
        let Ok(ac) = AhoCorasick::builder()
            .kind(Some(AhoCorasickKind::ContiguousNFA))
            .build(patterns)
        else {
            return 0;
        };
        s.counts = vec![0; ac.patterns_len()];
        s.matcher = Some(ac);
        s.counts.len()
    })
}

#[no_mangle]
pub extern "C" fn scan() -> usize {
    STATE.with_borrow_mut(|s| {
        s.matches.clear();
        let Some(ac) = &s.matcher else { return 0 };
        for m in ac.find_overlapping_iter(&s.input) {
            let i = m.pattern().as_usize();
            if s.counts[i] == 0 {
                s.matches.push(i as u32);
            }
            s.counts[i] += 1;
        }
        let n = s.matches.len();
        for i in 0..n {
            let index = s.matches[i] as usize;
            s.matches.push(std::mem::take(&mut s.counts[index]));
        }
        n
    })
}

#[no_mangle]
pub extern "C" fn result() -> *const u32 {
    STATE.with_borrow(|s| s.matches.as_ptr())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overlapping_and_reset() {
        STATE.with_borrow_mut(|s| s.input = "人人\n人人人\n一期一会".as_bytes().to_vec());
        assert_eq!(compile(), 3);
        STATE.with_borrow_mut(|s| s.input = "人人人".as_bytes().to_vec());
        assert_eq!(scan(), 2);
        STATE.with_borrow(|s| assert_eq!(s.matches, [0, 1, 2, 1]));
        STATE.with_borrow_mut(|s| s.input = "人人".as_bytes().to_vec());
        assert_eq!(scan(), 1);
        STATE.with_borrow(|s| assert_eq!(s.matches, [0, 1]));
    }
}
