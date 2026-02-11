(function () {
  const form = document.getElementById('invoiceForm');
  const resultBox = document.getElementById('invoiceResult');
  const resultText = document.getElementById('resultText');
  const submitBtn = document.getElementById('submitBtn');

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function normalizeMobile(value) {
    return value.replace(/\s+/g, '');
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();

    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const formData = new FormData(form);
    const payload = {
      studentName: formData.get('studentName'),
      parentMobile: normalizeMobile(formData.get('parentMobile')),
      grade: formData.get('grade'),
      feeType: formData.get('feeType'),
      amount: formData.get('amount'),
      dueDate: formData.get('dueDate'),
      description: formData.get('description')
    };

    submitBtn.disabled = true;
    submitBtn.textContent = 'Generating invoice...';

    try {
      const response = await fetch('/api/invoices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Unable to create invoice.');
      }

      const smsStatus = data.smsResponse.success
        ? `✅ Parent mobile notification sent (${escapeHtml(data.smsResponse.mode)} mode).`
        : `⚠️ Invoice created, but SMS sending failed: ${escapeHtml(data.smsResponse.info)}.`;

      resultText.innerHTML = `
        <p><strong>Invoice Generated:</strong> ${escapeHtml(data.invoice.invoiceNumber)}</p>
        <p><strong>Student:</strong> ${escapeHtml(data.invoice.studentName)} | <strong>Amount:</strong> ₹${escapeHtml(Number(data.invoice.amount).toFixed(2))}</p>
        <p>${smsStatus}</p>
        <p><strong>Secure Invoice Link:</strong><br><a href="${escapeHtml(data.downloadLink)}" target="_blank" rel="noopener">${escapeHtml(data.downloadLink)}</a></p>
      `;
      resultBox.style.display = 'block';
      form.reset();
    } catch (error) {
      resultText.innerHTML = `<p style="color:#a13030;"><strong>Error:</strong> ${escapeHtml(error.message)}</p>`;
      resultBox.style.display = 'block';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Generate Invoice + Send Mobile Alert';
    }
  });
})();
